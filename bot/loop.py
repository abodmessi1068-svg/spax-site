# يحدّث بيانات صفحة سباكس كل 5 دقايق وقت السوق وينشرها في فرع data
# يشتغل على GitHub Actions (المستودع العام، الدقائق مجانية)
import datetime as dt
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
BOT = os.path.dirname(os.path.abspath(__file__))
OUT = "/tmp/site_out"
PUB = "/tmp/pub"
STEP = 5 * 60
MAX_RUN = 340 * 60          # أقل من حد GitHub (6 ساعات)
URL = "https://cdn.cboe.com/api/global/delayed_quotes/options/_SPX.json"
HDR = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
       "Accept": "application/json", "Referer": "https://www.cboe.com/"}


def market_window(t):
    """من 9:25 الصبح لين 4:20 العصر بتوقيت نيويورك، من الاثنين للجمعة."""
    if t.weekday() >= 5:
        return False
    m = t.hour * 60 + t.minute
    return 9 * 60 + 25 <= m <= 16 * 60 + 20


def run(*cmd):
    subprocess.run(cmd, cwd=BOT, check=True)


def cycle():
    req = urllib.request.Request(URL, headers=HDR)
    for i in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r, open(os.path.join(BOT, "spx.json"), "wb") as f:
                f.write(r.read())
            break
        except Exception as e:
            print("Cboe:", e)
            if i == 2:
                raise
            time.sleep(10)
    run(sys.executable, "spx_walls.py", "data", "--file", "spx.json")
    try:
        run(sys.executable, "spx_walls.py", "candles")
    except Exception as e:
        print("candles:", e)
    shutil.rmtree(OUT, ignore_errors=True)
    run(sys.executable, os.path.join("dashboard", "site_update.py"), OUT)
    publish()


def publish():
    shutil.rmtree(PUB, ignore_errors=True)
    shutil.copytree(OUT, PUB)
    repo = os.environ["GITHUB_REPOSITORY"]
    url = f"https://x-access-token:{os.environ['GH_TOKEN']}@github.com/{repo}.git"
    stamp = dt.datetime.now(NY).strftime("%Y-%m-%d %H:%M")
    g = ["git", "-C", PUB]
    subprocess.run(g + ["init", "-q", "-b", "data"], check=True)
    subprocess.run(g + ["add", "."], check=True)
    subprocess.run(g + ["-c", "user.name=spax-bot", "-c", "user.email=spax-bot@users.noreply.github.com",
                        "commit", "-qm", "data " + stamp], check=True)
    subprocess.run(g + ["push", "-qf", url, "data"], check=True)
    print("✅ نشرت", stamp)


def main():
    start = time.time()
    once = "--once" in sys.argv
    while True:
        t = dt.datetime.now(NY)
        if once or market_window(t):
            try:
                cycle()
            except Exception as e:
                print("❌ فشلت الدورة:", e)
        else:
            m = t.hour * 60 + t.minute
            if t.weekday() < 5 and m < 9 * 60 + 25:
                # بدري قبل الافتتاح: ننتظر بدل ما نطلع، عشان تشغيلة وحدة تكفي اليوم
                wait = (9 * 60 + 25 - m) * 60
                if time.time() - start + wait > MAX_RUN:
                    print("بدري مرة، التشغيلة الجاية تكمل")
                    return
                print("قبل الافتتاح، أنتظر", wait // 60, "دقيقة")
                time.sleep(wait)
                continue
            print("السوق مسكّر", t.strftime("%a %H:%M"))
            return
        if once:
            return
        wait = STEP - (time.time() % STEP) + 15
        if time.time() - start + wait > MAX_RUN:
            print("وصلت حد وقت التشغيل، التشغيلة الجاية تكمل")
            return
        time.sleep(wait)


if __name__ == "__main__":
    main()
