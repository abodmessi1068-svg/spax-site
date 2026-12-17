import json, collections, math, datetime as dt, sys, os
d=json.load(open(sys.argv[1] if len(sys.argv)>1 else 'contracts.json'))
S=d['spot']; rows=d['rows']
puts=[r for r in rows if r['type']=='Put']
print('put delta sample', [ (r['strike'],r.get('delta')) for r in puts[100:103]])
print('fields missing', collections.Counter(k for r in rows for k in ['bid','ask','iv','delta','gamma','volume','open_interest'] if k not in r))
exps=sorted({r['exp'] for r in rows})
contracts=[]; strikes=[]; levels=[]
for e in exps:
    R=[r for r in rows if r['exp']==e]
    by=collections.defaultdict(lambda: collections.defaultdict(float))
    for r in R:
        oi=r.get('open_interest',0); v=r.get('volume',0); g=r.get('gamma',0); de=r.get('delta',0)
        bid,ask=r.get('bid',0),r.get('ask',0); mid=round((bid+ask)/2,2) if ask>0 else r.get('last_trade_price',0)
        c='c' if r['type']=='Call' else 'p'; sgn=1 if c=='c' else -1
        gex=sgn*g*oi*100*S*S*0.01
        dex=de*oi*100*S; vdex=de*v*100*S
        b=by[r['strike']]; b[c+'_oi']+=oi; b[c+'_vol']+=v; b[c+'_gex']+=gex; b[c+'_dex']+=dex; b[c+'_vdex']+=vdex; b[c+'_mid']=mid
        contracts.append({"id":f"{e} {r['type'][0]}{int(r['strike'])}","exp":e,"type":r['type'],"strike":r['strike'],"bid":bid,"ask":ask,"mid":mid,
          "spread":round(ask-bid,2) if ask>0 else None,"iv":round(r.get('iv',0)*100,1),"delta":round(de,3),"gamma":round(g,5),
          "theta":round(r.get('theta',0),2),"vega":round(r.get('vega',0),2),"oi":int(oi),"volume":int(v),
          "vol_oi":round(v/oi,2) if oi>0 else None,"dist":round(r['strike']-S,1),
          "gex_m":round(gex/1e6,2),"premium_k":round(mid*v*100/1e3,1)})
    srt=sorted(by)
    for k in srt:
        b=by[k]
        strikes.append({"exp":e,"strike":k,"call_oi":int(b['c_oi']),"put_oi":int(b['p_oi']),"call_vol":int(b['c_vol']),"put_vol":int(b['p_vol']),
          "call_gex":round(b['c_gex']/1e6,1),"put_gex":round(b['p_gex']/1e6,1),"net_gex":round((b['c_gex']+b['p_gex'])/1e6,1),
          "net_dex":round((b['c_dex']+b['p_dex'])/1e6,1),"vol_dex":round((b['c_vdex']+b['p_vdex'])/1e6,1)})
    # levels
    tg=sum(b['c_gex']+b['p_gex'] for b in by.values())
    cum=0; flip=None; prev=None
    for k in srt:
        cum+=by[k]['c_gex']+by[k]['p_gex']
        if prev is not None and (prev<0)!=(cum<0): flip=k
        prev=cum
    if flip and ((tg<0 and flip<S) or (tg>0 and flip>S)): flip=None
    above=[k for k in srt if k>=S]; below=[k for k in srt if k<=S]
    cw=max(above,key=lambda k:by[k]['c_gex']) if above else None
    pw=min(below,key=lambda k:by[k]['p_gex']) if below else None
    mag=max(srt,key=lambda k:by[k]['c_oi']+by[k]['p_oi'])
    def pain(x): return sum(by[k]['c_oi']*max(0,x-k)+by[k]['p_oi']*max(0,k-x) for k in srt)
    mp=min(srt,key=pain)
    atm=min(srt,key=lambda k:abs(k-S)); strad=by[atm]['c_mid']+by[atm]['p_mid']
    coi=sum(b['c_oi'] for b in by.values()); poi=sum(b['p_oi'] for b in by.values())
    cv=sum(b['c_vol'] for b in by.values()); pv=sum(b['p_vol'] for b in by.values())
    levels.append({"exp":e,"spot":round(S,2),"total_gex_b":round(tg/1e9,2),"regime":"موجبة" if tg>0 else "سالبة",
      "flip":flip,"call_wall":cw,"put_wall":pw,"magnet":mag,"max_pain":mp,"atm":atm,"straddle":round(strad,1),
      "net_dex_b":round(sum(b['c_dex']+b['p_dex'] for b in by.values())/1e9,2),
      "vol_dex_b":round(sum(b['c_vdex']+b['p_vdex'] for b in by.values())/1e9,2),
      "pc_oi":round(poi/coi,2) if coi else None,"pc_vol":round(pv/cv,2) if cv else None,"call_vol":int(cv),"put_vol":int(pv)})

# ---- محاكاة GEX مع تغيّر السعر (بلاك-شولز، IV ثابت لكل سترايك، الانتهاء 16:00 نيويورك) ----
NOW=dt.datetime.fromisoformat(d['time_ny'])
def bs_gamma(s,k,iv,t):
    if iv<=0 or t<=0: return 0.0
    d1=(math.log(s/k)+0.5*iv*iv*t)/(iv*math.sqrt(t))
    return math.exp(-d1*d1/2)/math.sqrt(2*math.pi)/(s*iv*math.sqrt(t))
profile=[]
for L in levels:
    e=L['exp']; t=max((dt.datetime.fromisoformat(e+" 16:00")-NOW).total_seconds(),300)/(365*24*3600)
    R=[r for r in rows if r['exp']==e and r.get('iv',0)>0]
    grid=[round(S*(1+p/1000)/5)*5 for p in range(-30,31,2)]
    prev=None; flips=[]
    for P in sorted(set(grid)):
        tot=sum((1 if r['type']=='Call' else -1)*bs_gamma(P,r['strike'],r['iv'],t)*r.get('open_interest',0)*100*P*P*0.01 for r in R)
        profile.append({"exp":e,"price":P,"gex_b":round(tot/1e9,2)})
        if prev is not None and (prev[1]<0)!=(tot<0):
            # تقاطع خطي بين النقطتين
            flips.append(round(prev[0]+(P-prev[0])*(-prev[1])/(tot-prev[1])))
        prev=(P,tot)
    L['sim_flip']=min(flips,key=lambda f:abs(f-S)) if flips else None
# ---- توحيد الأرقام مع البوت والمؤشر (نفس التعريفات) ----
BL=d.get('bot_levels') or {}
for L in levels:
    b=BL.get(L['exp'])
    if not b: continue
    for k_site,k_bot in (('call_wall','call_wall'),('put_wall','put_wall'),('magnet','magnet'),('max_pain','max_pain'),('total_gex_b','total_gex_b'),('pc_oi','pc'),('pc_vol','pc_vol'),('net_dex_b','dex_b')):
        if b.get(k_bot) is not None: L[k_site]=b[k_bot]
    if b.get('em'): L['straddle']=b['em']
    L['sim_flip']=b.get('flip')
    L['regime']='موجبة' if L['total_gex_b']>0 else 'سالبة'
TV=d.get('tv')
code="اسم الحقل: exp تاريخ الانتهاء"
meta_common={"source":"Cboe delayed quotes _SPX (تأخير ~15 دقيقة)","as_of_ny":d['time_ny'],"last_trade":d['quote']['last_trade_time'],"spot":S}
SRC=open(os.path.abspath(__file__),encoding="utf-8").read()
def dump(name,rows,code):
    meta=[{"label":"المصدر","value":meta_common["source"]},{"label":"وقت اللقطة (نيويورك)","value":meta_common["as_of_ny"]},
          {"label":"آخر صفقة","value":meta_common["last_trade"]},{"label":"الطريقة","value":code},
          {"label":"build.py","value":SRC,"type":"code","lang":"python"},{"label":"Input","value":"contracts.json (من بوت Spx-walls)"}]
    json.dump({"rows":rows,"meta":meta},open(name+'.json','w'),ensure_ascii=False)
dump('levels',levels,"لكل انتهاء: GEX الكلي (مليار$ لكل 1% حركة، كول + وبوت − بافتراض الديلر)، نقطة الانقلاب = أول تغيّر إشارة في GEX التراكمي، جدار الكول = أعلى GEX كول فوق السعر، جدار البوت = أدنى GEX بوت تحت السعر، المغناطيس = أعلى OI، Max Pain، الستراددل = منتصف كول+بوت عند أقرب سترايك. DEX = دلتا×OI×100×السعر.")
dump('strikes',strikes,"لكل سترايك ضمن ±5%: OI والحجم للكول والبوت، GEX بالمليون$ لكل 1%، DEX المراكز (مليون$) ودلتا التداول = دلتا×الحجم×100×السعر (بدون اتجاه شراء/بيع).")
dump('contracts',contracts,"كل عقد ضمن ±5% لأقرب 3 انتهاءات: bid/ask/mid، IV%، الإغريقيات، OI، الحجم، الحجم÷OI، المسافة عن السعر، GEX مليون$، قيمة البريميوم المتداولة (ألف$ = mid×حجم×100).")
dump('gex_profile',profile,"GEX الكلي (مليار$ لكل 1%) لو السعر كان عند كل مستوى بين −3% و+3%، بجاما بلاك-شولز من IV كل عقد ووقت الانتهاء 16:00 نيويورك، بنفس الفائدة المفتوحة. نقطة الانقلاب المحاكاة = أقرب تقاطع للصفر من السعر.")
dump('levels',levels,"لكل انتهاء: GEX الكلي (مليار$ لكل 1%، كول + وبوت − بافتراض الديلر)، الجدران، المغناطيس، Max Pain، الستراددل ATM، DEX، ونقطة الانقلاب المحاكاة sim_flip من gex_profile.")
json.dump({'tv':TV,'time_ny':d['time_ny']},open('tv.json','w'),ensure_ascii=False)
for l in levels: print(l)
print(len(strikes),len(contracts))
