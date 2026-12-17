# يبني data/spx_daily.json: إغلاقات SPX اليومية من Cboe (history/SPX_cboe.csv) + شمعة اليوم من لقطة contracts.json
import csv, json, sys, datetime as dt
hist, snap, out = sys.argv[1], sys.argv[2], sys.argv[3]
rows = []
with open(hist) as f:
    for r in csv.DictReader(f):
        try: rows.append([dt.datetime.strptime(r['DATE'], '%m/%d/%Y').date().isoformat(), round(float(r['SPX']), 2)])
        except Exception: pass
rows = rows[-260:]
s = json.load(open(snap)); q = s['quote']; today = (q.get('last_trade_time') or s['time_ny'])[:10]  # تاريخ آخر صفقة (قبل الافتتاح = آخر يوم تداول)
rows = [r for r in rows if r[0] < today]
lv = s.get('live') or {}
last = lv.get('price') or q['close']   # السعر الحين من Yahoo/CNBC لو توفر وقت التحديث
tm = lv.get('time') or (q.get('last_trade_time') or s['time_ny'])[11:16]
json.dump({"closes": rows, "today": {"date": today, "time": tm, "src": lv.get('src') or 'Cboe', "open": round(q['open'], 2), "high": round(max(q['high'], last), 2), "low": round(min(q['low'], last), 2), "last": round(last, 2), "prev": round(q['prev_day_close'], 2)},
           "meta": [{"label": "المصدر", "value": "إغلاقات SPX اليومية من Cboe + لقطة Cboe المتأخرة لليوم"}]}, open(out, 'w'), ensure_ascii=False)
print(len(rows), rows[-1], today)
