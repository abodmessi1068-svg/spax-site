#!/usr/bin/env python3
"""جدران أوبشن SPX — يشتغل على GitHub Actions ويرسل النتيجة على تيليجرام.

الأوضاع:
  auto / today / next   رسالة الجدران (مع سطر المؤشر)
      --init-state       يبدأ متابعة اليوم إذا ما بدأت (وقت السوق)
  watch                  تنبيهات حيّة: لمس / ارتداد / كسر عند الجدران
  summary                ملخص اليوم بعد الإغلاق
"""
import csv
import datetime as dt
import json
import time
import math
import os
import re
import sys
import urllib.parse
import urllib.request
import urllib.error
from zoneinfo import ZoneInfo

URL = "https://cdn.cboe.com/api/global/delayed_quotes/options/_SPX.json"
NY = ZoneInfo("America/New_York")
SYM = re.compile(r"^(SPXW?)(\d{6})([CP])(\d{8})$")
BAND = 0.05          # نطاق الجاما والبيانات
WALL_BAND = 0.015    # نطاق الجدران (±1.5%)
MAGNET_BAND = 0.01
LOG_FILE = "walls_log.csv"
STATE_FILE = "state.json"

# نفس إعدادات المؤشر الافتراضية
ZONE = 3.0      # عرض منطقة الجدار ±
REACT = 5.0     # كم نقطة يبعد السعر عن المنطقة عشان ينحسب ارتداد
CONFIRM = 2     # كم فحص متتالي برّا المنطقة عشان ينحسب كسر
MERGE = 6.0     # الجدران اللي بينها أقل من كذا تندمج في منطقة وحدة
VOL_GAP = 60
NEW_WALL_MIN = 3000  # أقل حجم لتنبيه "جدار حجم جديد"
NEW_WALL_MAX = 4     # أقصى عدد تنبيهات جدار جديد باليوم    # أقل وقت (دقائق) بين رسالتين لجدران الحجم

NAMES = {"C": "مقاومة Call", "P": "دعم Put", "M": "مغناطيس", "X": "Max Pain", "G": "انقلاب الجاما", "V": "جدار حجم"}
ORDER = ["C", "M", "X", "G", "P", "V"]


def fetch(url=URL):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
    for i in range(3):  # إعادة المحاولة لو انقطع الاتصال مؤقتاً
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except (urllib.error.URLError, ConnectionError, TimeoutError) as e:
            if i == 2:
                raise
            print(f"⚠️ Cboe محاولة {i + 1}: {e}")
            time.sleep(5 * (i + 1))


QUOTE = {}


LIVE = None  # (السعر، المصدر، الوقت بنيويورك) من موقع ثاني قبل الإرسال


def live_price(ref):
    """يسحب سعر SPX الحين من موقع ثاني (Yahoo ثم CNBC) قبل ما يرسل. يرجع None لو فشل أو السعر غريب."""
    srcs = [
        ("Yahoo", "https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1m&range=1d",
         lambda j: (j["chart"]["result"][0]["meta"]["regularMarketPrice"], j["chart"]["result"][0]["meta"].get("regularMarketTime"))),
        ("CNBC", "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=.SPX&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json",
         lambda j: (float(str(j["FormattedQuoteResult"]["FormattedQuote"][0]["last"]).replace(",", "")), None)),
    ]
    for name, url, get in srcs:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=15) as r:
                p, ts = get(json.load(r))
            p = float(p)
            if ref and abs(p / ref - 1) > 0.05:  # سعر غريب: نتجاهله
                print(f"{name}: سعر غريب {p}")
                continue
            tm = dt.datetime.fromtimestamp(ts, NY).strftime("%H:%M") if ts else now_ny().strftime("%H:%M")
            print(f"السعر الحين من {name}: {p:,.2f} ({tm} نيويورك)")
            return (p, name, tm)
        except Exception as e:
            print(f"{name}: ما قدرت أسحب السعر ({e})")
    return None


def live_line(snap):
    if not LIVE:
        return None
    p, src, tm = LIVE
    return f"⚡ السعر الحين: {p:,.2f} ({src} {tm} نيويورك) · لقطة العقود {snap:,.2f}"


def parse(raw):
    d = raw.get("data", raw)
    for f in ("open", "high", "low", "close", "prev_day_close", "current_price", "price_change", "last_trade_time"):
        if f in d:
            QUOTE[f] = d[f]
    spot = float(d.get("current_price") or d.get("close") or 0)
    rows = []
    for o in d.get("options", []):
        m = SYM.match(str(o.get("option", "")))
        if not m:
            continue
        _, ymd, cp, k = m.groups()
        rows.append({
            "exp": dt.date(2000 + int(ymd[:2]), int(ymd[2:4]), int(ymd[4:])),
            "cp": cp,
            "strike": int(k) / 1000,
            "oi": float(o.get("open_interest") or 0),
            "vol": float(o.get("volume") or 0),
            "gamma": float(o.get("gamma") or 0),
            "raw": o,
        })
    if not spot or not rows:
        raise SystemExit("البيانات وصلت فاضية من Cboe")
    return spot, rows


def pick_expiry(rows, mode, now_ny):
    exps = sorted({r["exp"] for r in rows})
    today = now_ny.date()
    after_close = now_ny.hour * 60 + now_ny.minute >= 16 * 60
    if mode == "next" or (mode == "auto" and after_close):
        cands = [e for e in exps if e > today]
    else:
        cands = [e for e in exps if e >= today]
    return cands[0] if cands else exps[-1]


def analyze(spot, rows, exp):
    S = {}
    for r in rows:
        if r["exp"] != exp:
            continue
        s = S.setdefault(r["strike"], {"coi": 0.0, "poi": 0.0, "cvol": 0.0, "pvol": 0.0, "cg": 0.0, "pg": 0.0})
        if r["cp"] == "C":
            s["coi"] += r["oi"]; s["cvol"] += r["vol"]; s["cg"] += r["gamma"] * r["oi"]
        else:
            s["poi"] += r["oi"]; s["pvol"] += r["vol"]; s["pg"] += r["gamma"] * r["oi"]
    strikes = sorted(S)

    def pain(x):
        return sum(S[k]["coi"] * max(0, x - k) + S[k]["poi"] * max(0, k - x) for k in strikes)
    max_pain = min(strikes, key=pain)

    wide = [k for k in strikes if spot * (1 - BAND) <= k <= spot * (1 + BAND)]
    band = [k for k in wide if spot * (1 - WALL_BAND) <= k <= spot * (1 + WALL_BAND)] or wide
    has_gamma = any(S[k]["cg"] or S[k]["pg"] for k in wide)
    near = [k for k in band if abs(k - spot) <= spot * MAGNET_BAND] or band
    magnet = max(near, key=lambda k: S[k]["coi"] + S[k]["poi"])
    above = [k for k in band if k > spot and k != magnet]
    below = [k for k in band if k < spot and k != magnet]

    res = sorted(above, key=lambda k: S[k]["coi"], reverse=True)[:3]
    sup = sorted(below, key=lambda k: S[k]["poi"], reverse=True)[:3]
    call_wall = max(above, key=lambda k: S[k]["cg"] if has_gamma else S[k]["coi"], default=None)
    put_wall = max(below, key=lambda k: S[k]["pg"] if has_gamma else S[k]["poi"], default=None)

    mult = 100 * spot * spot * 0.01
    net = {k: (S[k]["cg"] - S[k]["pg"]) * mult for k in wide}
    total_gex = sum(net.values())

    flip, cum, prev = None, 0.0, None
    for k in wide:
        cum += net[k]
        if prev is not None and (prev < 0) != (cum < 0):
            if flip is None or abs(k - spot) < abs(flip - spot):
                flip = k
        prev = cum

    # انقلاب يعارض وضع الجاما الكلي يلخبط المؤشر — نتجاهله
    if flip is not None and (spot > flip) != (total_gex > 0):
        flip = None

    vol_c = sorted([k for k in band if S[k]["cvol"] > 0], key=lambda k: S[k]["cvol"], reverse=True)[:3]
    vol_p = sorted([k for k in band if S[k]["pvol"] > 0], key=lambda k: S[k]["pvol"], reverse=True)[:3]

    tot_c = sum(S[k]["coi"] for k in strikes)
    tot_p = sum(S[k]["poi"] for k in strikes)
    try:
        X = extras(spot, rows, exp)
    except Exception as e:  # الإضافات ما توقف البوت
        print("extras:", e); X = {"sim_flip": None, "em": None, "dex_b": None, "pc_vol": None, "unusual": []}
    if has_gamma and X["sim_flip"] and (spot > X["sim_flip"]) == (total_gex > 0):
        flip = X["sim_flip"]
    return {
        "X": X,
        "S": S, "spot": spot, "exp": exp, "max_pain": max_pain, "res": res, "sup": sup,
        "call_wall": call_wall, "put_wall": put_wall, "magnet": magnet,
        "total_gex": total_gex, "flip": flip if has_gamma else None, "has_gamma": has_gamma,
        "pc": (tot_p / tot_c) if tot_c else 0, "vol_c": vol_c, "vol_p": vol_p,
    }


def extras(spot, rows, exp, t=None):
    """إضافات اللوحة: انقلاب الجاما بالمحاكاة، الستراددل، الدلتا، بوت/كول بالحجم، النشاط غير العادي."""
    t = t or now_ny()
    R = [r for r in rows if r["exp"] == exp and spot * (1 - BAND) <= r["strike"] <= spot * (1 + BAND)]
    out = {"sim_flip": None, "em": None, "dex_b": None, "pc_vol": None, "unusual": []}
    if not R:
        return out
    g = lambda r, k: float(r["raw"].get(k) or 0)
    T = max((dt.datetime.combine(exp, dt.time(16, 0), tzinfo=t.tzinfo) - t).total_seconds(), 300) / (365 * 24 * 3600)

    def bsg(P, k, iv):
        if iv <= 0:
            return 0.0
        d1 = (math.log(P / k) + 0.5 * iv * iv * T) / (iv * math.sqrt(T))
        return math.exp(-d1 * d1 / 2) / math.sqrt(2 * math.pi) / (P * iv * math.sqrt(T))
    prev, flips = None, []
    for pct in range(-30, 31, 2):
        P = round(spot * (1 + pct / 1000) / 5) * 5
        tot = sum((1 if r["cp"] == "C" else -1) * bsg(P, r["strike"], g(r, "iv")) * r["oi"] * 100 * P * P * 0.01 for r in R)
        if prev is not None and (prev[1] < 0) != (tot < 0) and tot != prev[1]:
            flips.append(round(prev[0] + (P - prev[0]) * (-prev[1]) / (tot - prev[1])))
        prev = (P, tot)
    out["sim_flip"] = min(flips, key=lambda f: abs(f - spot)) if flips else None
    mid = lambda r: (g(r, "bid") + g(r, "ask")) / 2 if g(r, "ask") > 0 else g(r, "last_trade_price")
    atm = min({r["strike"] for r in R}, key=lambda k: abs(k - spot))
    out["em"] = round(sum(mid(r) for r in R if r["strike"] == atm), 1) or None
    out["dex_b"] = round(sum(g(r, "delta") * r["oi"] * 100 * spot for r in R) / 1e9, 2)
    cv = sum(r["vol"] for r in R if r["cp"] == "C"); pv = sum(r["vol"] for r in R if r["cp"] == "P")
    out["pc_vol"] = round(pv / cv, 2) if cv else None
    un = [(r["strike"], r["cp"], int(r["vol"]), mid(r) * r["vol"] * 100) for r in R
          if r["vol"] > r["oi"] and r["vol"] >= 500 and mid(r) * r["vol"] * 100 >= 100_000]
    out["unusual"] = sorted(un, key=lambda u: -u[3])[:4]
    return out


def fmt(k):
    return f"{k:,.0f}"


def pine_line(a, extra_v=()):
    S, parts, seen = a["S"], [], set()
    for k in a["res"]:
        parts.append(f"{k:g}:C:{S[k]['coi']:.0f}"); seen.add(k)
    if a["call_wall"] and a["call_wall"] not in seen:
        parts.append(f"{a['call_wall']:g}:C:{S[a['call_wall']]['coi']:.0f}")
    m = a["magnet"]
    parts.append(f"{m:g}:M:{S[m]['coi'] + S[m]['poi']:.0f}")
    seen = set()
    for k in a["sup"]:
        parts.append(f"{k:g}:P:{S[k]['poi']:.0f}"); seen.add(k)
    if a["put_wall"] and a["put_wall"] not in seen:
        parts.append(f"{a['put_wall']:g}:P:{S[a['put_wall']]['poi']:.0f}")
    parts.append(f"{a['max_pain']:g}:X:0")
    if a["flip"]:
        parts.append(f"{a['flip']:g}:G:0")
    # جدران الحجم (تداول اليوم) — تظهر بس وقت السوق
    for k in sorted(set(a.get("vol_c", []) + a.get("vol_p", []) + list(extra_v)), reverse=True):
        parts.append(f"{k:g}:V:{S[k]['cvol'] + S[k]['pvol']:.0f}")
    # وضع الجاما دايماً (+ موجبة، - سالبة). المؤشر القديم يتجاهله بأمان.
    if a["has_gamma"]:
        # الحقل الثالث: جدار الجاما كول_بوت (SPX Desk يقراه، والمؤشرات القديمة تتجاهله)
        gw = f"{a['call_wall'] or 0:g}_{a['put_wall'] or 0:g}"
        parts.append(("+" if a["total_gex"] > 0 else "-") + ":J:" + gw)
    # إضافات v5 (المؤشر القديم v4 ما يفهمها — حدّث المؤشر)
    X = a.get("X") or {}
    parts.append(f"{a['spot']:.2f}:S:{snap_epoch()}")
    if X.get("em"):
        parts.append(f"{X['em']:.1f}:E:0")
    if a["has_gamma"]:
        parts.append(f"{a['total_gex'] / 1e9:.2f}:T:0")
    if X.get("dex_b") is not None:
        parts.append(f"{X['dex_b']:.2f}:D:0")
    parts.append(f"{a['pc']:.2f}:R:0")
    if X.get("pc_vol") is not None:
        parts.append(f"{X['pc_vol']:.2f}:Q:0")
    for k, cp, v, _ in X.get("unusual", []):
        parts.append(f"{k:g}:U{cp}:{v}")
    return ",".join(parts)


def snap_epoch():
    """وقت آخر صفقة في لقطة Cboe (ثواني يونكس) عشان المؤشر يعرف إذا البيانات قديمة."""
    try:
        ts = dt.datetime.fromisoformat(str(QUOTE.get("last_trade_time"))).replace(tzinfo=NY)
        return int(ts.timestamp())
    except (TypeError, ValueError):
        return 0


def snap_fresh(t, max_min=40):
    try:
        ts = dt.datetime.fromisoformat(str(QUOTE.get("last_trade_time"))).replace(tzinfo=NY)
    except (TypeError, ValueError):
        return False
    return ts.date() == t.date() and (t - ts).total_seconds() <= max_min * 60


def new_wall_alert(a, st, t):
    """🔔 جدار حجم جديد: سترايك تداوله اليوم أكبر من أقوى جدار فائدة الصبح، وما كان من جدران الصبح."""
    if not snap_fresh(t):
        return None
    S = a["S"]
    big = max([S[k]["coi"] for k in a["res"]] + [S[k]["poi"] for k in a["sup"]] + [0])
    need = max(big, NEW_WALL_MIN)
    morning = [(l["lo"], l["hi"]) for l in st["levels"]]
    done = st.setdefault("nw_alerted", [])
    cands = []
    for k in S:
        if abs(k - a["spot"]) > a["spot"] * WALL_BAND:
            continue
        v = S[k]["cvol"] + S[k]["pvol"]
        if v < need or k in done:
            continue
        if any(lo - MERGE <= k <= hi + MERGE for lo, hi in morning):
            continue
        cands.append((v, k))
    if not cands or len(done) >= NEW_WALL_MAX:
        return None
    v, k = max(cands)
    done.append(k)
    c, p = S[k]["cvol"], S[k]["pvol"]
    side = "كول" if c >= p else "بوت"
    where = "فوق السعر ← مقاومة محتملة" if k > a["spot"] else "تحت السعر ← دعم محتمل"
    return "\n".join([
        f"🔔 جدار حجم جديد: {fmt(k)}",
        f"تداول اليوم: كول {c:,.0f} · بوت {p:,.0f} (المجموع {v:,.0f}) · أغلبه {side}",
        f"أكبر من أقوى جدار فائدة الصبح ({big:,.0f} عقد)",
        f"{where}" + (f" · السعر الحين {LIVE[0]:,.2f}" if LIVE else ""),
        "",
        "📋 السطر المحدّث (الصقه في SPX Walls Pro و SPX Desk):",
        pine_line(a, extra_v=[k]),
        "",
        "الحجم يقول وين التداول، ما يقول مين اشترى ومين باع",
        "بيانات Cboe متأخرة · للتعلّم مو توصية",
    ])


def message(a):
    S = a["S"]
    res = " · ".join(f"{fmt(k)} ({S[k]['coi']:,.0f})" for k in a["res"]) or "—"
    sup = " · ".join(f"{fmt(k)} ({S[k]['poi']:,.0f})" for k in a["sup"]) or "—"
    m = a["magnet"]
    lines = [
        f"📊 جدران SPX — عقود {a['exp']:%Y-%m-%d}",
        f"السعر: {a['spot']:,.2f}",
        "",
        f"🔴 مقاومات (Call): {res}",
    ]
    if live_line(a["spot"]):
        lines.insert(2, live_line(a["spot"]))
    if a["has_gamma"] and a["call_wall"]:
        lines.append(f"   أقوى جدار Call بالجاما: {fmt(a['call_wall'])}")
    lines += [
        f"🟡 المغناطيس: {fmt(m)} ({S[m]['coi'] + S[m]['poi']:,.0f})",
        f"🟢 دعوم (Put): {sup}",
    ]
    if a["has_gamma"] and a["put_wall"]:
        lines.append(f"   أقوى جدار Put بالجاما: {fmt(a['put_wall'])}")
    lines.append(f"🟣 Max Pain: {fmt(a['max_pain'])}")
    if a["flip"]:
        lines.append(f"🟠 انقلاب الجاما (محاكاة): {fmt(a['flip'])}")
    X = a.get("X") or {}
    if X.get("em"):
        lines.append(f"📏 الحركة المتوقعة: ±{X['em']:.1f} ({a['spot'] - X['em']:,.0f} – {a['spot'] + X['em']:,.0f})")
    if X.get("unusual"):
        lines.append("🔥 نشاط غير عادي: " + " · ".join(f"{'كول' if cp == 'C' else 'بوت'} {fmt(k)} ({v:,})" for k, cp, v, _ in X["unusual"]))
    if a["has_gamma"]:
        regime = "موجبة ← تذبذب أهدأ وارتدادات من الجدران" if a["total_gex"] > 0 else "سالبة ← حركة أعنف وكسر أسهل"
        lines.append(f"⚖️ الجاما: {regime}")
    lines += [
        f"📈 نسبة Put/Call (عقود مفتوحة): {a['pc']:.2f}",
        "",
        "📋 سطر المؤشر (انسخه والصقه في إعدادات SPX Walls):",
        pine_line(a),
        "",
        "بيانات Cboe متأخرة · قراءة للمستويات مو توصية",
    ]
    return "\n".join(lines)


def telegram(text):
    tok = os.environ.get("TELEGRAM_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not tok:
        print(text)
        return
    if not chat:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{tok}/getUpdates", timeout=30) as r:
            upd = json.load(r)
        chats = [u["message"]["chat"]["id"] for u in upd.get("result", []) if "message" in u]
        if not chats:
            raise SystemExit("أرسل أي رسالة للبوت في تيليجرام أول، وبعدها شغّل مرة ثانية")
        chat = str(chats[-1])
        print(f"TELEGRAM_CHAT_ID: {chat}")
    data = urllib.parse.urlencode({"chat_id": chat, "text": text}).encode()
    for i in range(3):  # إعادة المحاولة لو انقطع الاتصال مؤقتاً
        try:
            with urllib.request.urlopen(f"https://api.telegram.org/bot{tok}/sendMessage", data=data, timeout=30) as r:
                r.read()
            print("✅ انرسلت الرسالة على تيليجرام")
            return
        except (urllib.error.URLError, ConnectionError, TimeoutError) as e:
            print(f"⚠️ تيليجرام محاولة {i + 1}: {e}")
            time.sleep(3 * (i + 1))
    print("❌ ما انرسلت الرسالة بعد 3 محاولات")


RIYADH = ZoneInfo("Asia/Riyadh")


def yahoo_candles(interval, rng):
    """شموع SPX من Yahoo (^GSPC): [(وقت نيويورك، افتتاح، أعلى، أدنى، إغلاق)]."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval={interval}&range={rng}"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124 Safari/537.36"})
    with urllib.request.urlopen(req, timeout=20) as r:
        res = json.load(r)["chart"]["result"][0]
    q = res["indicators"]["quote"][0]
    out = []
    for i, ts in enumerate(res.get("timestamp") or []):
        o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
        if None not in (o, h, l, c):
            out.append((dt.datetime.fromtimestamp(ts, NY), o, h, l, c))
    return out


def ar(txt):
    """يرتّب الحروف العربية للرسم (لو المكتبات موجودة)."""
    try:
        import arabic_reshaper
        from bidi.algorithm import get_display
        return get_display(arabic_reshaper.reshape(txt))
    except Exception:
        return txt


def chart_png(a, title, candles, path="chart.png"):
    """شارت: شموع SPX + الجدران والمغناطيس وMax Pain والانقلاب ونطاق الحركة المتوقعة."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    X = a.get("X") or {}
    fig, ax = plt.subplots(figsize=(11, 6.2), dpi=130)
    fig.patch.set_facecolor("#0d1117"); ax.set_facecolor("#0d1117")
    for i, (_, o, h, l, c) in enumerate(candles):
        col = "#26a69a" if c >= o else "#ef5350"
        ax.vlines(i, l, h, color=col, linewidth=1)
        ax.add_patch(plt.Rectangle((i - 0.35, min(o, c)), 0.7, max(abs(c - o), 0.3), color=col))
    n = max(len(candles), 1)
    last = candles[-1][4] if candles else a["spot"]
    lv = []
    for k in a["res"][:3]:
        lv.append((k, "#ef5350", "-", ar("كول") + f" {k:,.0f}"))
    for k in a["sup"][:3]:
        lv.append((k, "#26a69a", "-", ar("بوت") + f" {k:,.0f}"))
    if a.get("magnet"):
        lv.append((a["magnet"], "#fdd835", "-", ar("مغناطيس") + f" {a['magnet']:,.0f}"))
    if a.get("max_pain"):
        lv.append((a["max_pain"], "#ab47bc", "--", f"Max Pain {a['max_pain']:,.0f}"))
    if a.get("flip"):
        lv.append((a["flip"], "#ffa726", "--", ar("انقلاب الجاما") + f" {a['flip']:,.0f}"))
    ys = [c[3] for c in candles] + [c[2] for c in candles] + [last]
    lo, hi = min(ys), max(ys)
    span = max(hi - lo, 20)
    shown = sorted([x for x in lv if lo - span * 0.6 <= x[0] <= hi + span * 0.6], key=lambda x: x[0])
    for y, *_ in shown:
        lo, hi = min(lo, y), max(hi, y)
    gap = (hi - lo) * 0.045   # مسافة بين العناوين عشان ما تركب فوق بعض
    ty = []
    for y, *_ in shown:
        ty.append(max(y, ty[-1] + gap) if ty else y)
    for (y, col, ls, lab), yy in zip(shown, ty):
        ax.axhline(y, color=col, linestyle=ls, linewidth=1.4, alpha=0.9)
        ax.text(n + 0.5, yy, lab, color=col, fontsize=9, va="center", ha="left",
                bbox=dict(boxstyle="round,pad=0.15", fc="#0d1117", ec="none"))
    em = X.get("em")
    if em:
        ax.axhspan(a["spot"] - em, a["spot"] + em, color="#42a5f5", alpha=0.08)
    ax.axhline(last, color="#ffffff", linestyle=":", linewidth=1)
    ax.text(n + 0.5, last, f"{last:,.2f}", color="#000", fontsize=9, va="center", ha="left",
            bbox=dict(boxstyle="round,pad=0.2", fc="#ffffff", ec="none"))
    ax.set_xlim(-1, n + 14)
    ax.set_ylim(lo - span * 0.08, hi + span * 0.08)
    step = max(1, n // 8)
    ax.set_xticks(range(0, n, step))
    ax.set_xticklabels([candles[i][0].strftime("%m/%d %H:%M") for i in range(0, n, step)], rotation=0, fontsize=8, color="#8b949e")
    ax.tick_params(colors="#8b949e", labelsize=8)
    ax.yaxis.tick_right()
    for sp in ax.spines.values():
        sp.set_color("#30363d")
    ax.grid(color="#21262d", linewidth=0.6)
    ax.set_title(title, color="#e6edf3", fontsize=12, loc="right")
    fig.text(0.01, 0.01, ar("الشموع: Yahoo (^GSPC) · الجدران: Cboe متأخرة 15 د · للتعلّم مو توصية"), color="#8b949e", fontsize=8)
    fig.tight_layout()
    fig.savefig(path, facecolor=fig.get_facecolor())
    plt.close(fig)
    return path


def telegram_photo(path, caption=""):
    tok = os.environ.get("TELEGRAM_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not tok or not chat:
        print("صورة جاهزة:", path)
        return
    b = "----spxwalls" + str(int(time.time()))
    body = b""
    for k, v in (("chat_id", chat), ("caption", caption[:1000])):
        body += f"--{b}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode()
    body += f"--{b}\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"chart.png\"\r\nContent-Type: image/png\r\n\r\n".encode()
    body += open(path, "rb").read() + f"\r\n--{b}--\r\n".encode()
    for i in range(3):
        try:
            req = urllib.request.Request(f"https://api.telegram.org/bot{tok}/sendPhoto", data=body,
                                         headers={"Content-Type": f"multipart/form-data; boundary={b}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                r.read()
            print("✅ انرسلت الصورة على تيليجرام")
            return
        except Exception as e:
            print("إعادة محاولة إرسال الصورة:", e)
            time.sleep(3)


def report(spot, rows, t, kind):
    """kind = preopen (4:30 العصر الرياض) أو close (12:30 الليل الرياض): رسالة + شارت."""
    if kind == "close":
        summary(t)                                   # ملخص اليوم: اللمسات والارتداد والكسر
        a = analyze(spot, rows, pick_expiry(rows, "next", t))
        rng, iv, ttl = "1d", "5m", f"SPX · {ar('إغلاق')} {t:%Y-%m-%d}"
    else:
        a = analyze(spot, rows, pick_expiry(rows, "today", t))
        rng, iv, ttl = "5d", "30m", f"SPX · {ar('قبل الافتتاح')} {t:%Y-%m-%d}"
    telegram(message(a))                             # الجدران + سطر المؤشر
    log(a, t)
    try:
        c = yahoo_candles(iv, rng)
        if c:
            rt = t.astimezone(RIYADH)
            cap = ("🌙 إغلاق" if kind == "close" else "🌅 شارت قبل الافتتاح") + f" · {rt:%H:%M} الرياض · عقود {a['exp']:%Y-%m-%d} · مو توصية"
            telegram_photo(chart_png(a, ttl, c), cap)
    except Exception as e:
        print("ما قدرت أسوي الشارت:", e)


def log(a, now_ny):
    new = not os.path.exists(LOG_FILE)
    with open(LOG_FILE, "a", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        if new:
            w.writerow(["run_time_ny", "expiry", "spot", "call_wall", "put_wall", "magnet", "max_pain", "gamma_flip", "net_gex", "put_call"])
        w.writerow([now_ny.strftime("%Y-%m-%d %H:%M"), a["exp"], round(a["spot"], 2), a["call_wall"], a["put_wall"],
                    a["magnet"], a["max_pain"], a["flip"], round(a["total_gex"]), round(a["pc"], 2)])


# ── متابعة اليوم (تنبيهات حيّة + ملخص) ──

def now_ny():
    forced = os.environ.get("SPX_NOW")  # للتجربة فقط: "2026-12-03 10:00"
    if forced:
        return dt.datetime.strptime(forced, "%Y-%m-%d %H:%M").replace(tzinfo=NY)
    return dt.datetime.now(NY)


def market_open(t):
    if t.weekday() >= 5:
        return False
    m = t.hour * 60 + t.minute
    return 9 * 60 + 30 <= m <= 16 * 60 + 15


def load_state():
    try:
        with open(STATE_FILE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def save_state(st):
    with open(STATE_FILE, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False, indent=1)


def new_state(a, t):
    types = {}
    pairs = [(k, "C") for k in a["res"]] + [(a["call_wall"], "C"), (a["magnet"], "M")]
    pairs += [(k, "P") for k in a["sup"]] + [(a["put_wall"], "P"), (a["max_pain"], "X"), (a["flip"], "G")]
    for k, ty in pairs:
        if k is not None:
            types.setdefault(float(k), set()).add(ty)
    # دمج الجدران المتلاصقة في مناطق (نفس المؤشر)
    zones = []
    for k in sorted(types):
        if zones and k - zones[-1]["hi"] < MERGE:
            zones[-1]["hi"] = k
            zones[-1]["types"] |= types[k]
        else:
            zones.append({"lo": k, "hi": k, "types": set(types[k])})
    levels = [{"lo": z["lo"], "hi": z["hi"], "types": sorted(z["types"], key=ORDER.index),
               "st": 0, "sd": 0, "tc": 0, "bn": 0, "br": 0, "oc": 0} for z in reversed(zones)]
    regime = (1 if a["total_gex"] > 0 else -1) if a["has_gamma"] else 0
    return {"date": t.date().isoformat(), "exp": str(a["exp"]), "regime": regime,
            "open": a["spot"], "prev": a["spot"], "last": a["spot"], "levels": levels}


def zone_txt(l):
    return fmt(l["lo"]) if l["lo"] == l["hi"] else f"{fmt(l['lo'])}–{fmt(l['hi'])}"


def level_name(l):
    return " + ".join(NAMES[t] for t in l["types"])


def track(st, spot):
    """يحدّث العدّادات بنفس منطق المؤشر، ويرجع الأحداث الجديدة."""
    prev, events = st["prev"], []
    for l in st["levels"]:
        lo, hi = l["lo"] - ZONE, l["hi"] + ZONE
        mid = (l["lo"] + l["hi"]) / 2
        touched_now = False
        if l["st"] == 0 and min(prev, spot) <= hi and max(prev, spot) >= lo:
            l["st"], l["sd"], l["oc"] = 1, (1 if prev < mid else -1), 0
            l["tc"] += 1
            touched_now = True
        if l["st"] == 1:
            sd = l["sd"]
            beyond = spot > hi if sd == 1 else spot < lo
            l["oc"] = l["oc"] + 1 if beyond else 0
            broke = l["oc"] >= CONFIRM
            bounced = not broke and (spot < lo - REACT if sd == 1 else spot > hi + REACT)
            if broke or bounced:
                l["st"] = 0
                l["br" if broke else "bn"] += 1
                up = (sd == 1 and broke) or (sd == -1 and bounced)
                events.append(("كسر مؤكد" if broke else "ارتداد", l, up))
                continue
        if touched_now:
            events.append(("لمس", l, None))
    st["prev"] = st["last"] = spot
    return events


def volume_msg(a, st, t):
    """رسالة جدران الحجم: بس إذا تغيّرت وبعد ساعة على الأقل من آخر وحدة."""
    top = sorted(set(a["vol_c"] + a["vol_p"]))
    if not top or top == st.get("vol_top"):
        return None
    last = st.get("vol_t")
    if last and (t - dt.datetime.fromisoformat(last)).total_seconds() < VOL_GAP * 60:
        return None
    st["vol_top"], st["vol_t"] = top, t.isoformat()
    S = a["S"]
    c = " · ".join(f"{fmt(k)} ({S[k]['cvol']:,.0f})" for k in a["vol_c"]) or "—"
    p = " · ".join(f"{fmt(k)} ({S[k]['pvol']:,.0f})" for k in a["vol_p"]) or "—"
    return "\n".join([
        f"📦 جدران الحجم اليوم · السعر {a['spot']:,.2f}" + (f" · الحين {LIVE[0]:,.2f} ({LIVE[1]} {LIVE[2]})" if LIVE else ""),
        "أكثر السترايكات تداولاً في عقود اليوم (الحجم، مو الفائدة المفتوحة):",
        "",
        f"🔴 Call: {c}",
        f"🟢 Put: {p}",
        "",
        "الحجم يقول وين التداول، ما يقول مين اشترى ومين باع",
        "",
        "ℹ️ ما تحتاج تغيّر سطر المؤشر: الجدران الأساسية نفسها",
        "بيانات Cboe متأخرة · للتعلّم مو توصية",
    ])


def watch(spot, rows, t):
    if not market_open(t):
        print("السوق مسكّر، ما فيه متابعة الحين")
        return
    st = load_state()
    today = t.date().isoformat()
    exp = next((e for e in sorted({r["exp"] for r in rows}) if str(e) == today), None) or pick_expiry(rows, "today", t)
    a = analyze(spot, rows, exp)
    if not st or st.get("date") != today or "lo" not in (st["levels"] or [{}])[0]:
        st = new_state(a, t)
        print(f"بدأت متابعة اليوم: {len(st['levels'])} منطقة")
    events = track(st, LIVE[0] if LIVE else spot)  # اللمس والكسر على السعر الحين لو توفر
    vmsg = volume_msg(a, st, t)
    nmsg = new_wall_alert(a, st, t)
    save_state(st)
    if vmsg:
        telegram(vmsg)
    if nmsg:
        telegram(nmsg)
    if not events:
        print(f"ما فيه جديد · السعر {spot:,.2f}")
        return
    lines = [f"🔔 تحديث الجدران · السعر الحين {LIVE[0]:,.2f} ({LIVE[1]} {LIVE[2]} نيويورك)" if LIVE else f"🔔 تحديث الجدران · السعر {spot:,.2f} (متأخر 15 د)", ""]
    for kind, l, up in events:
        if kind == "لمس":
            lines.append(f"🔔 {zone_txt(l)} {level_name(l)}: لمسها السعر")
        else:
            if kind == "ارتداد":
                what = "ارتد لفوق منها ▲" if up else "ارتد لتحت منها ▼"
            else:
                what = "طلع فوقها وثبت (شمعتين) ▲" if up else "نزل تحتها وثبت (شمعتين) ▼"
            lines.append(f"{'🟢' if up else '🔴'} {zone_txt(l)} {level_name(l)}: {what} · {'📈 ميل كول' if up else '📉 ميل بوت'}")
    lines += ["", "تنبيهات TradingView من المؤشر أسرع · للمتابعة مو للدخول"]
    telegram("\n".join(lines))


def summary(t):
    st = load_state()
    if not st or st.get("date") != t.date().isoformat() or "lo" not in (st["levels"] or [{}])[0]:
        print("ما فيه متابعة لليوم، ما فيه ملخص")
        return
    touched = [l for l in st["levels"] if l["tc"]]
    quiet = [l for l in st["levels"] if not l["tc"]]
    move = st["last"] - st["open"]
    lines = [f"📊 ملخص اليوم {st['date']}",
             f"السعر: من {st['open']:,.2f} إلى {st['last']:,.2f} ({move:+,.1f} نقطة)", ""]
    if touched:
        for l in touched:
            lines.append(f"{zone_txt(l)} {level_name(l)}: لمس {l['tc']} · ارتداد {l['bn']} · كسر {l['br']}")
        bn = sum(l["bn"] for l in touched)
        br = sum(l["br"] for l in touched)
        if bn + br:
            lines += ["", f"المجموع: {bn} ارتداد مقابل {br} كسر ({round(bn / (bn + br) * 100)}% ارتداد)"]
        if st.get("regime"):
            exp_txt = "موجبة، والمتوقع ارتداد" if st["regime"] > 0 else "سالبة، والمتوقع كسر"
            lines.append(f"الجاما كانت {exp_txt}")
    else:
        lines.append("ولا جدار انلمس اليوم")
    if quiet:
        lines += ["", "ما انلمست: " + "، ".join(zone_txt(l) for l in quiet)]
    lines += ["", "قراءة للتعلّم مو توصية"]
    telegram("\n".join(lines))


def snapshot(spot, rows, t):
    """يحفظ السلسلة كاملة (أقرب انتهاءين) في snapshot.json — بدون تيليجرام."""
    exps = [e for e in sorted({r["exp"] for r in rows}) if e >= t.date()][:2]
    out = {"time_ny": t.strftime("%Y-%m-%d %H:%M"), "spot": round(spot, 2), "quote": QUOTE, "expiries": {}}
    for e in exps:
        S = {}
        for r in rows:
            if r["exp"] != e or not (spot * (1 - BAND) <= r["strike"] <= spot * (1 + BAND)):
                continue
            s = S.setdefault(r["strike"], {"strike": r["strike"], "call_oi": 0, "put_oi": 0, "call_vol": 0, "put_vol": 0, "call_gxoi": 0.0, "put_gxoi": 0.0})
            side = "call" if r["cp"] == "C" else "put"
            s[side + "_oi"] += int(r["oi"])
            s[side + "_vol"] += int(r["vol"])
            s[side + "_gxoi"] += round(r["gamma"] * r["oi"], 6)
        out["expiries"][str(e)] = [S[k] for k in sorted(S)]
    with open("snapshot.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0)
    # تفاصيل كل عقد (للوحة): نفس النطاق، أقرب 3 انتهاءات
    keep = ("bid", "ask", "iv", "delta", "gamma", "theta", "vega", "open_interest", "volume",
            "last_trade_price", "bid_size", "ask_size", "change")
    exps3 = [e for e in sorted({r["exp"] for r in rows}) if e >= t.date()][:3]
    contracts = []
    for r in rows:
        if r["exp"] in exps3 and spot * (1 - BAND) <= r["strike"] <= spot * (1 + BAND):
            c = {"exp": str(r["exp"]), "type": "Call" if r["cp"] == "C" else "Put", "strike": r["strike"]}
            for k in keep:
                v = r["raw"].get(k)
                if isinstance(v, (int, float)):
                    c[k] = v
            contracts.append(c)
    with open("contracts.json", "w", encoding="utf-8") as f:
        tv, bot_levels = None, {}
        try:
            a = analyze(spot, rows, pick_expiry(rows, "auto", t))
            tv = {"exp": str(a["exp"]), "line": pine_line(a)}
            # نفس تعريفات البوت والمؤشر لكل انتهاء، عشان الموقع والمؤشر يعطون نفس الأرقام
            for e in exps3:
                b = analyze(spot, rows, e); X = b.get("X") or {}
                bot_levels[str(e)] = {"call_wall": b["call_wall"], "put_wall": b["put_wall"], "magnet": b["magnet"],
                                      "max_pain": b["max_pain"], "flip": b["flip"], "pc": round(b["pc"], 2),
                                      "total_gex_b": round(b["total_gex"] / 1e9, 2), "em": X.get("em"),
                                      "pc_vol": X.get("pc_vol"), "dex_b": X.get("dex_b")}
        except Exception as e:
            print("tv line:", e)
        json.dump({"time_ny": out["time_ny"], "spot": out["spot"], "quote": QUOTE, "live": {"price": LIVE[0], "src": LIVE[1], "time": LIVE[2]} if LIVE else None, "rows": contracts, "tv": tv, "bot_levels": bot_levels}, f)
    print(f"✅ contracts.json: {len(contracts)} عقد")
    print(f"✅ snapshot.json: {', '.join(f'{k} ({len(v)} سترايك)' for k, v in out['expiries'].items())}")


SENT_FILE = "sent.json"


def walls(spot, rows, t, mode, init=False):
    a = analyze(spot, rows, pick_expiry(rows, mode, t))
    telegram(message(a))
    log(a, t)
    if init and market_open(t):
        st = load_state()
        if not st or st.get("date") != t.date().isoformat():
            save_state(new_state(a, t))
            print("بدأت متابعة اليوم")


def smart(spot, rows, t):
    """تشغيل واحد كل 15 دقيقة يقرر بنفسه وش يرسل حسب وقت نيويورك."""
    if t.weekday() >= 5:
        print("عطلة نهاية الأسبوع")
        return
    today = t.date().isoformat()
    try:
        sent = json.load(open(SENT_FILE, encoding="utf-8"))
    except (OSError, ValueError):
        sent = {}
    if sent.get("date") != today:
        sent = {"date": today}
    m = t.hour * 60 + t.minute
    rt = t.astimezone(RIYADH)
    rm = rt.hour * 60 + rt.minute
    # 🌅 4:30 العصر بتوقيت الرياض: الجدران + شارت قبل الافتتاح
    if 16 * 60 + 30 <= rm < 17 * 60 + 15 and not sent.get("preopen"):
        report(spot, rows, t, "preopen"); sent["preopen"] = 1
    if 9 * 60 + 40 <= m < 10 * 60 + 30 and not sent.get("open"):
        walls(spot, rows, t, "today", init=True); sent["open"] = 1
    if market_open(t):
        watch(spot, rows, t)
    # 🌙 12:30 الليل بتوقيت الرياض (بعد إغلاق نيويورك): ملخص + جدران بكرة + شارت اليوم
    if 30 <= rm < 75 and m >= 16 * 60 and not sent.get("close"):
        report(spot, rows, t, "close"); sent["close"] = 1
    with open(SENT_FILE, "w", encoding="utf-8") as f:
        json.dump(sent, f)
    print("smart:", sent)


def main():
    args = sys.argv[1:]
    mode = args[0] if args and args[0] in ("auto", "today", "next", "watch", "summary", "data", "smart", "note", "price", "preopen", "close", "candles") else "auto"
    t = now_ny()
    if mode == "summary":
        summary(t)
        return
    if mode == "candles":  # شموع SPX من Yahoo لعدة فريمات → candles.json (لصورة المنصة)
        out = {"time_ny": t.strftime("%Y-%m-%d %H:%M")}
        for iv, rg in (("1m", "1d"), ("5m", "5d"), ("15m", "5d"), ("30m", "1mo"), ("60m", "1mo")):
            try:
                out[iv] = [[c[0].strftime("%Y-%m-%d %H:%M"), round(c[1], 2), round(c[2], 2), round(c[3], 2), round(c[4], 2)] for c in yahoo_candles(iv, rg)]
            except Exception as e:
                out[iv] = []
                print(iv, "فشل:", e)
        with open("candles.json", "w") as f:
            json.dump(out, f)
        print({k: len(v) for k, v in out.items() if isinstance(v, list)})
        return
    if mode == "note":  # رسالة نصية جاهزة (تحليل) من مدخل الـ workflow
        txt = os.environ.get("NOTE_TEXT", "").strip()
        if txt:
            telegram(txt)
        return
    raw = json.load(open(args[args.index("--file") + 1], encoding="utf-8")) if "--file" in args else fetch()
    spot, rows = parse(raw)
    global LIVE
    LIVE = live_price(spot)
    if mode == "price":  # تجربة: يطبع السعر بس بدون إرسال
        return
    if mode == "watch":
        watch(spot, rows, t)
    elif mode == "data":
        snapshot(spot, rows, t)
    elif mode == "smart":
        smart(spot, rows, t)
    elif mode in ("preopen", "close"):
        report(spot, rows, t, mode)
    else:
        walls(spot, rows, t, mode, init="--init-state" in args)


if __name__ == "__main__":
    main()
