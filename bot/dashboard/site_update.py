# يبني ملفات بيانات موقع سباكس من آخر لقطة في المستودع
# الاستخدام: python3 dashboard/site_update.py <مجلد الإخراج>
# يطلع: contracts.json gex_profile.json levels.json strikes.json tv.json spx_daily.json
import json, os, subprocess, sys

repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "site_out")
os.makedirs(out, exist_ok=True)
snap = os.path.join(repo, "contracts.json")

subprocess.run([sys.executable, os.path.join(repo, "dashboard", "build.py"), snap], cwd=out, check=True, stdout=subprocess.DEVNULL)
daily = os.path.join(out, "spx_daily.json")
subprocess.run([sys.executable, os.path.join(repo, "dashboard", "spx_daily.py"),
                os.path.join(repo, "history", "SPX_cboe.csv"), snap, daily], check=True, stdout=subprocess.DEVNULL)

# نكمّل الإغلاقات الناقصة من شموع الساعة (candles.json من وضع candles)
d = json.load(open(daily))
cpath = os.path.join(repo, "candles.json")
if os.path.exists(cpath):
    last = {}
    for r in json.load(open(cpath)).get("60m", []):
        last[r[0][:10]] = r[4]
    have = {r[0] for r in d["closes"]}
    add = [[k, round(v, 2)] for k, v in sorted(last.items()) if k not in have and k < d["today"]["date"]]
    d["closes"] = sorted(d["closes"] + add)[-260:]
# إغلاق أمس الرسمي من Cboe بدل شمعة الساعة
prev = d["today"].get("prev")
if prev and d["closes"]:
    d["closes"][-1][1] = round(prev, 2)
json.dump(d, open(daily, "w"), ensure_ascii=False)

s = json.load(open(snap))
print(json.dumps({"out": out, "time_ny": s.get("time_ny"), "spot": s.get("spot"),
                  "last_trade": (s.get("quote") or {}).get("last_trade_time"),
                  "files": sorted(os.listdir(out))}, ensure_ascii=False))
