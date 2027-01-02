{
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (v, d = 0) => (v == null || v === '' || isNaN(+v)) ? '—' : (+v).toLocaleString('en-US', {minimumFractionDigits: d, maximumFractionDigits: d});
const K = (v) => { const a = Math.abs(v); return a >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : a >= 1e3 ? Math.round(v / 1e3) + 'K' : String(Math.round(v)); };
const C = {r: '#ff3b5c', g: '#1fd18b', y: '#f5c542', o: '#ff8a3d', b: '#3d8bff', p: '#b57bff', m: '#8f9bb0', w: '#e9eef5'};
const St = {lv: {cw: 1, pw: 1, flip: 1, mag: 1, mp: 1, em: 1, cc: 1, pc: 1, hi: 1, lo: 1, prev: 1}, i: 0, range: 0.005, vol: true, oi: false, pd: 5};
let A = null;

/* ---------- شموع 5د من السعر الحي SPX500 (تنبيه TradingView → جدول Google) ---------- */
const CN = {bars: [], day: null};
async function loadCandles() {
  try {
    const q = 'select B,E where A is not null order by A desc limit 600';
    const u = 'https://docs.google.com/spreadsheets/d/13a9k7B5y_1nDmlgJaYqSJIqaIabAFt6EUOIyYASbxlI/gviz/tq?tqx=out:json&sheet=Sheet1&tq=' + encodeURIComponent(q) + '&t=' + Date.now();
    const t = await (await fetch(u, {cache: 'no-store'})).text();
    const rows = JSON.parse(t.slice(t.indexOf('(') + 1, t.lastIndexOf(')'))).table.rows.map((r) => r.c);
    const T = (c) => { if (!c) return null; const v = c.v; if (typeof v === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(v)) return v.slice(0, 16);
      const m = typeof v === 'string' && v.match(/^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+))?/); if (!m) return null; const p2 = (x) => String(x).padStart(2, '0'); return `${m[1]}-${p2(+m[2] + 1)}-${p2(m[3])} ${p2(m[4] || 0)}:${p2(m[5] || 0)}`; };
    const pts = rows.map((c) => ({t: T(c[0]), p: c[1] && c[1].v != null ? +c[1].v : NaN})).filter((x) => x.t && isFinite(x.p)).reverse();
    if (!pts.length) return;
    const day = pts[pts.length - 1].t.slice(0, 10), B = new Map();
    pts.filter((x) => x.t.slice(0, 10) === day).forEach((x) => {
      const mi = +x.t.slice(11, 13) * 60 + +x.t.slice(14, 16), k = mi - mi % 5, b = B.get(k);
      if (!b) B.set(k, {k, o: x.p, h: x.p, l: x.p, c: x.p}); else { b.h = Math.max(b.h, x.p); b.l = Math.min(b.l, x.p); b.c = x.p; }
    });
    CN.bars = [...B.values()].sort((a, b) => a.k - b.k).slice(-78); CN.day = day;
    if (A && A.D && !$('#deskView').hidden) render();
  } catch (e) {}
}
loadCandles(); setInterval(loadCandles, 60000);

/* ---------- المستويات المهمة ---------- */
function keyLevels(l) {
  const D = A.D, L = [], add = (p, name, kind, g) => { if (p == null || isNaN(+p)) return; const e = L.find((x) => Math.abs(x.p - p) < 0.01); if (e) { if (!e.name.includes(name)) e.name += ' · ' + name; e.gs.push(g); } else L.push({p: +p, name, kind, gs: [g]}); };
  add(l.call_wall, 'جدار الكول', 'res', 'cw'); add(l.put_wall, 'جدار البوت', 'sup', 'pw'); add(l.magnet, 'المغناطيس', 'mag', 'mag');
  add(l.max_pain, 'Max Pain', 'mp', 'mp'); add(l.sim_flip, 'انقلاب الجاما', 'flip', 'flip');
  if (l.straddle) { add(+(l.spot + l.straddle).toFixed(1), 'أعلى المتوقع', 'em', 'em'); add(+(l.spot - l.straddle).toFixed(1), 'أدنى المتوقع', 'em', 'em'); }
  const rows = D.strikes.filter((r) => r.exp === l.exp && Math.abs(r.strike - l.spot) <= l.spot * 0.03);
  rows.filter((r) => r.strike > l.spot).sort((a, b) => b.call_oi - a.call_oi).slice(0, 3).forEach((r) => add(r.strike, 'تركّز كول', 'res', 'cc'));
  rows.filter((r) => r.strike < l.spot).sort((a, b) => b.put_oi - a.put_oi).slice(0, 3).forEach((r) => add(r.strike, 'تركّز بوت', 'sup', 'pc'));
  if (D.today && l === D.levels[0]) { add(D.today.high, 'أعلى اليوم', 'day', 'hi'); add(D.today.low, 'أدنى اليوم', 'day', 'lo'); add(D.today.prev, 'إغلاق أمس', 'day', 'prev'); }
  return L.sort((a, b) => b.p - a.p);
}
const kindColor = (k) => ({res: C.r, sup: C.g, mag: C.y, mp: C.p, flip: C.o, em: C.b, day: C.m}[k] || C.w);

/* ---------- خريطة السيولة ---------- */
function drawMap(l, lv) {   // سلّم: سعر البوت يسار · السترايك · الشارت · سعر الكول يمين
  const box = $('#dkMap'), W = box.clientWidth, H = box.clientHeight; if (!W) return;
  const LV = window.SPAX_LIVE, LIVE = LV && LV.fresh && LV.spx != null ? LV.spx : null;
  const ctr = LIVE != null ? LIVE : l.spot;
  const lo = ctr * (1 - St.range), hi = ctr * (1 + St.range);
  const PW = 56, AXW = 58, CW = 56, ax = PW + AXW, Wc = W - CW;   // عمود البوت · عمود السترايك · الشارت · عمود الكول
  const y = (v) => 10 + (H - 20) * (hi - v) / (hi - lo);
  const rows = A.D.strikes.filter((r) => r.exp === l.exp && r.strike >= lo && r.strike <= hi);
  const MS = [St.vol && {c: 'call_vol', p: 'put_vol', op: 1}, St.oi && {c: 'call_oi', p: 'put_oi', op: .45}].filter(Boolean);
  MS.forEach((m) => { m.mx = Math.max(1, ...rows.map((r) => Math.max(r[m.c] || 0, r[m.p] || 0))); });
  const PX = {}; A.D.contracts.forEach((q) => { if (q.exp === l.exp) PX[q.type[0] + q.strike] = q.mid; });
  const step = rows.length > 1 ? Math.abs(y(rows[0].strike) - y(rows[1].strike)) : 10, th = Math.max(2, Math.min(20, step * 0.82)), maxL = (Wc - ax) * 0.42;
  const kk = Math.max(1, Math.ceil(14 / Math.max(1, step)));   // نكتب كل سترايك لو فيه مكان، وإلا كل ثاني/ثالث
  let o = `<defs><linearGradient id="gl" x1="0" x2="1"><stop offset="0" stop-color="${C.g}" stop-opacity=".2"/><stop offset="1" stop-color="${C.g}" stop-opacity=".85"/></linearGradient><linearGradient id="rl" x1="0" x2="1"><stop offset="0" stop-color="${C.r}" stop-opacity=".2"/><stop offset="1" stop-color="${C.r}" stop-opacity=".85"/></linearGradient></defs>`;
  o += `<rect x="0" y="0" width="${PW}" height="${H}" fill="${C.r}" fill-opacity=".12"/><rect x="${Wc}" y="0" width="${CW}" height="${H}" fill="${C.g}" fill-opacity=".12"/>`;
  o += `<text x="${PW / 2}" y="9" text-anchor="middle" font-size="8.5" fill="${C.r}">بوت $</text><text x="${Wc + CW / 2}" y="9" text-anchor="middle" font-size="8.5" fill="${C.g}">كول $</text>`;
  const fs = step >= 16 ? 11 : 10;
  rows.forEach((r) => {   // خط لكل سترايك + السترايك + سعر البوت يسار وسعر الكول يمين
    const yc = y(r.strike); o += `<line x1="${ax}" x2="${Wc}" y1="${yc}" y2="${yc}" stroke="#1c2433"/>`;
    if (Math.round(r.strike / 5) % kk) return;
    const pp = PX['P' + r.strike], cp = PX['C' + r.strike];
    o += `<text x="${ax - 6}" y="${yc + 4}" text-anchor="end" font-size="${fs}" font-weight="700" fill="${C.w}">${esc(num(r.strike))}</text>`;
    o += `<text x="${PW / 2}" y="${yc + 4}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="#ff8fa3">${pp > 0 ? esc(num(pp, 2)) : '—'}</text>`;
    o += `<text x="${Wc + CW / 2}" y="${yc + 4}" text-anchor="middle" font-size="${fs}" font-weight="700" fill="#7ef0be">${cp > 0 ? esc(num(cp, 2)) : '—'}</text>`;
  });
  if ($('#dkShowEM').checked && l.straddle) o += `<rect x="${ax}" y="${y(l.spot + l.straddle)}" width="${Wc - ax}" height="${y(l.spot - l.straddle) - y(l.spot + l.straddle)}" fill="${C.b}" fill-opacity=".07"/>`;
  const pxNow = LIVE != null ? LIVE : l.spot;
  rows.forEach((r, i) => { if (i % 2) o += `<rect x="${ax}" y="${y(r.strike) - step / 2}" width="${Wc - ax}" height="${step}" fill="#ffffff" fill-opacity=".018"/>`; });
  if ($('#dkShowBars').checked && MS.length) {   // شريط لكل سترايك من اليسار: فوق السعر حجم الكول (أخضر) وتحت السعر حجم البوت (أحمر)
    const bh = Math.max(2, Math.min(22, step * 0.62)), mL = (Wc - ax) * 0.78;
    const mx = MS.map((m) => Math.max(1, ...rows.map((r) => r.strike >= pxNow ? r[m.c] || 0 : r[m.p] || 0)));
    rows.forEach((r) => {
      const up = r.strike >= pxNow, cl = up ? C.g : C.r, yc = y(r.strike); let Lm = 0, lab = 0;
      MS.forEach((m, j) => { const v = r[up ? m.c : m.p] || 0, L = v / mx[j] * mL; if (!L) return; Lm = Math.max(Lm, L); if (!j) lab = v;
        o += j ? `<rect x="${ax + 1}" y="${yc - bh / 2}" width="${L}" height="${bh}" fill="none" stroke="${cl}" stroke-opacity=".8" stroke-dasharray="3 2"/>` : `<rect x="${ax + 1}" y="${yc - bh / 2}" width="${L}" height="${bh}" fill="${cl}" fill-opacity=".38"/><rect x="${ax + 1 + L - 3}" y="${yc - bh / 2}" width="3" height="${bh}" fill="${cl}"/>`; });
      if (lab && step >= 11 && !(Math.round(r.strike / 5) % kk)) o += `<text x="${ax + 1 + Lm - 6}" y="${yc + 4}" text-anchor="end" font-size="10" font-weight="700" fill="#e9eef5">${esc(K(lab))}</text>`;
    });
  }
  const LB = LV && LV.basis != null ? LV.basis : null;
  if ($('#dkShowCnd') && $('#dkShowCnd').checked && LB != null && CN.bars.length) {   // الشموع: كل شمعة قدام سعرها (SPX500 + الفرق = SPX)
    const n = Math.max(48, CN.bars.length), cw = (Wc - ax - 10) / n, bw = Math.max(1.5, cw * 0.62), x0 = Wc - 6 - cw * CN.bars.length;
    const cy = (v) => Math.max(2, Math.min(H - 2, y(v + LB)));
    CN.bars.forEach((b, i) => {
      if (b.h + LB < lo && b.l + LB < lo || b.l + LB > hi && b.h + LB > hi) return;
      const cx = x0 + cw * (i + .5), cl = b.c >= b.o ? '#26e0a0' : '#ff4d6d', t1 = cy(Math.max(b.o, b.c)), t2 = cy(Math.min(b.o, b.c));
      o += `<line x1="${cx}" x2="${cx}" y1="${cy(b.h)}" y2="${cy(b.l)}" stroke="${cl}" stroke-width="1.4"/><rect x="${cx - bw / 2}" y="${t1}" width="${bw}" height="${Math.max(1.5, t2 - t1)}" fill="${cl}" stroke="#05070b" stroke-width=".5"/>`;
    });
  }
  {   // المستويات: الجدران والجاما والمتوقع يسار، أعلى/أدنى اليوم وإغلاق أمس يمين
    const vis = lv.filter((x) => x.p >= lo && x.p <= hi && x.gs.some((g) => St.lv[g])).map((x) => ({...x, yy: y(x.p), R: x.kind === 'day'})).sort((a, b) => a.yy - b.yy);
    [false, true].forEach((R) => { const v2 = vis.filter((x) => x.R === R); for (let i = 1; i < v2.length; i++) if (v2[i].yy - (v2[i - 1].ly ?? v2[i - 1].yy) < 19) v2[i].ly = (v2[i - 1].ly ?? v2[i - 1].yy) + 19; });
    vis.forEach((x) => {
      const c = kindColor(x.kind), ly = x.ly ?? x.yy, txt = `${x.name} ${num(x.p, x.p % 1 ? 1 : 0)}`, w = txt.length * 6.4 + 16, x0 = x.R ? Wc - 6 - w : ax + 6;
      o += `<line x1="${ax}" x2="${Wc}" y1="${x.yy}" y2="${x.yy}" stroke="${c}" stroke-opacity=".75" stroke-dasharray="${x.kind === 'day' ? '2 4' : '6 4'}"/>`;
      if (Math.abs(ly - x.yy) > 2) { const xe = x.R ? x0 : x0 + w, d = x.R ? -1 : 1; o += `<path d="M${xe} ${ly} L${xe + d * 16} ${ly} L${xe + d * 32} ${x.yy}" fill="none" stroke="${c}" stroke-width="1.2" stroke-opacity=".9"/><circle cx="${xe + d * 32}" cy="${x.yy}" r="2.5" fill="${c}"/>`; }
      o += `<rect x="${x0}" y="${ly - 9}" width="${w}" height="18" rx="${x.R ? 3 : 9}" fill="${x.R ? '#e9eef5' : '#0a0e16'}" stroke="${c}" stroke-opacity=".8"/><text x="${x0 + w / 2}" y="${ly + 4}" text-anchor="middle" font-size="11" font-weight="${x.R ? 700 : 400}" fill="${x.R ? '#0a0e16' : c}" direction="rtl">${esc(txt)}</text>`;
    });
  }
  if (LIVE == null) o += `<line x1="${PW}" x2="${Wc}" y1="${y(l.spot)}" y2="${y(l.spot)}" stroke="#fff" stroke-width="1.5" stroke-dasharray="4 3"/><rect x="${PW + 2}" y="${y(l.spot) - 10}" width="${AXW - 4}" height="20" rx="4" fill="#fff"/><text x="${PW + AXW / 2}" y="${y(l.spot) + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#000">${esc(num(l.spot))}</text>`;
  else o += `<line x1="${ax}" x2="${Wc}" y1="${y(l.spot)}" y2="${y(l.spot)}" stroke="#fff" stroke-opacity=".3" stroke-width="1" stroke-dasharray="3 4"/>`;
  if (LIVE != null) {   // خط السعر الحي (SPX تقديري = SPX500 + الفرق) على عمود السترايك
    const cl = '#22d3ee', yv = Math.max(10, Math.min(H - 10, y(LIVE)));
    o += `<line x1="${ax}" x2="${Wc}" y1="${yv}" y2="${yv}" stroke="${cl}" stroke-width="2"/><rect x="${PW + 2}" y="${yv - 17}" width="${AXW - 4}" height="34" rx="4" fill="${cl}"/><text x="${PW + AXW / 2}" y="${yv - 2}" text-anchor="middle" font-size="11.5" font-weight="800" fill="#000">${esc(num(LIVE))}</text><text x="${PW + AXW / 2}" y="${yv + 12}" text-anchor="middle" font-size="9" font-weight="700" fill="#03343d">${LV && LV.px != null ? esc('500: ' + num(LV.px)) : ''}</text>`;
  }
  o += `<rect id="dkHov" x="${ax}" y="0" width="${Wc - ax}" height="${H}" fill="transparent"/>`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="خريطة السيولة والمستويات حول السعر">${o}</svg>`;
  const tip = document.createElement('div'); tip.className = 'dk-tip'; tip.hidden = true; box.appendChild(tip);
  box.querySelector('#dkHov').onpointermove = (ev) => {
    const b = box.getBoundingClientRect(), pv = hi - (ev.clientY - b.top - 10) / (H - 20) * (hi - lo);
    const r = rows.reduce((a, q) => !a || Math.abs(q.strike - pv) < Math.abs(a.strike - pv) ? q : a, null); if (!r) return;
    const cp = PX['C' + r.strike], pp = PX['P' + r.strike];
    tip.replaceChildren(); [`سترايك ${num(r.strike)}`, `الكول: ${cp > 0 ? num(cp, 2) + ' (العقد ' + num(cp * 100) + '$)' : '—'} · حجم ${num(r.call_vol)} · مفتوح ${num(r.call_oi)}`, `البوت: ${pp > 0 ? num(pp, 2) + ' (العقد ' + num(pp * 100) + '$)' : '—'} · حجم ${num(r.put_vol)} · مفتوح ${num(r.put_oi)}`].forEach((t, i) => { const d = document.createElement(i ? 'div' : 'b'); d.textContent = t; if (!i) d.style.display = 'block'; tip.appendChild(d); });
    tip.hidden = false; let x = ev.clientX - b.left + 12; if (x + tip.offsetWidth > b.width) x = ev.clientX - b.left - tip.offsetWidth - 12; tip.style.left = Math.max(0, x) + 'px'; tip.style.top = Math.max(0, ev.clientY - b.top - 20) + 'px';
  };
  box.querySelector('#dkHov').onpointerleave = () => { tip.hidden = true; };
}

/* ---------- العرض ---------- */
function ring(label, value, frac, color) {
  const r = 26, c = 2 * Math.PI * r, f = Math.max(0.04, Math.min(1, frac));
  return `<div class="dk-ring"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" fill="none" stroke="#263043" stroke-width="6"/><circle cx="32" cy="32" r="${r}" fill="none" stroke="${color}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${f * c} ${c}" transform="rotate(-90 32 32)"/><text x="32" y="36" text-anchor="middle" font-size="12" font-weight="700" fill="#e9eef5">${esc(value)}</text></svg>${esc(label)}</div>`;
}

/* ميل السوق الحي: علامات الأوبشن من آخر لقطة + السعر الحي مقابل الانقلاب والافتتاح والجدران + قراءة شارتك من TradingView */
function liveCtx(l) {
  const LV = window.SPAX_LIVE;
  if (!LV || !LV.fresh || LV.spx == null) return null;
  return {LV, l: Object.assign({}, l, {spot: LV.spx})};
}
function liveBias(lL, LV) {
  const b = A.calcBias(lL), add = (v, t) => { b.n++; b.sc += v; b.why.push(t); b.ws.push(v); };
  const s = lL.spot;
  if (lL.call_wall != null && s > lL.call_wall + 1) add(1, 'فوق جدار الكول (' + num(lL.call_wall) + ')');
  else if (lL.put_wall != null && s < lL.put_wall - 1) add(-1, 'تحت جدار البوت (' + num(lL.put_wall) + ')');
  if (LV.sc != null) add(LV.sc >= 2 ? 1 : LV.sc <= -2 ? -1 : 0, 'شارتك ' + (LV.sym || '') + ': ' + (LV.dec || '') + ' (' + (LV.sc > 0 ? '+' : '') + LV.sc + ' من 11)');
  if (LV.wd != null) add(LV.wd >= 60 ? 1 : LV.wd <= 40 ? -1 : 0, 'تدفق الحيتان (حجم '+(LV.sym||'الشارت')+') ' + num(LV.wd, 0) + '% شراء');
  const atWall = [lL.call_wall, lL.put_wall].some((w) => w != null && Math.abs(s - w) <= 3);
  if (atWall && Math.abs(b.sc) < 3) { b.res = 'متردد: السعر يختبر جدار'; b.cls = 'm'; }
  else if (b.sc >= 2) { b.res = 'ميل كول'; b.cls = 'c'; }
  else if (b.sc <= -2) { b.res = 'ميل بوت'; b.cls = 'p'; }
  else { b.res = 'متردد'; b.cls = 'm'; }
  b.live = true;
  return b;
}
function drawPicks(l0, l, b) {
  const D = A.D, px = l.spot, cap = +St.pd;
  const rows = D.contracts.filter((r) => r.exp === l0.exp && r.bid > 0 && r.ask > 0 && r.mid > 0 && r.mid <= cap && Math.abs(r.delta) > 0);
  const emLo = l0.spot - l0.straddle, emHi = l0.spot + l0.straddle;
  const side = (ty) => {
    const call = ty === 'Call';
    const c = rows.filter((r) => r.type === ty && (call ? r.strike >= l0.spot : r.strike <= l0.spot)).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta)).slice(0, 4).sort((x, y) => call ? x.strike - y.strike : y.strike - x.strike);
    const body = c.map((r) => {
      const be = call ? r.strike + r.mid : r.strike - r.mid;
      const need = call ? be - px : px - be;
      const wall = call ? l0.call_wall : l0.put_wall;
      const pastWall = call ? be > wall : be < wall;
      const inEM = be >= emLo && be <= emHi;
      const d = Math.abs(r.delta);
      const note = pastWall ? `<span class="wr">التعادل ${call ? 'فوق جدار الكول' : 'تحت جدار البوت'}</span>` : `<span class="ok">التعادل قبل الجدار</span>`;
      return `<tr><td><b>${esc(num(r.strike))}</b></td><td>${esc(num(r.mid, 2))}<br><span class="dk-mut" style="font-size:11px">${esc(num(r.bid, 2))} / ${esc(num(r.ask, 2))}</span></td><td>$${esc(num(r.mid * 100))}</td><td>${esc(num(d, 2))}<br><span class="dk-mut" style="font-size:11px">+$${esc(num(d * 10 * 100))} لو 10 نقاط</span></td><td>${esc(num(be, 1))}<br><span class="dk-mut" style="font-size:11px" dir="ltr">${need > 0 ? '+' : ''}${esc(num(need, 1))} نقطة</span></td><td>${esc(num(r.oi))}<br><span class="dk-mut" style="font-size:11px">${esc(num(r.volume))}</span></td><td style="white-space:normal;min-width:110px;font-size:12px">${note}${inEM ? '' : '<br><span class="wr">خارج الحركة المتوقعة</span>'}</td></tr>`;
    }).join('');
    const withBias = (call && b.cls === 'c') || (!call && b.cls === 'p');
    return `<div><h4 style="color:${call ? C.g : C.r}">${call ? 'كول ▲ (تربح لو طلع)' : 'بوت ▼ (تربح لو نزل)'}${withBias ? ' <span class="dk-mut" style="font-size:12px">· مع الميل الحالي</span>' : ''}</h4>` +
      (c.length ? `<div class="dk-scroll"><table class="dk-tbl"><thead><tr><th>السترايك</th><th>السعر<br><span style="font-size:11px">Bid / Ask</span></th><th>تكلفة العقد</th><th>الدلتا</th><th>التعادل<br><span style="font-size:11px">يحتاج حركة</span></th><th>OI<br><span style="font-size:11px">الحجم</span></th><th>ملاحظة</th></tr></thead><tbody>${body}</tbody></table></div>` : `<p class="dk-mut">ما فيه عقود بسعر $${cap} وتحت في اللقطة.</p>`) + '</div>';
  };
  $('#dkPick').innerHTML = side('Call') + side('Put');
  $('#dkPickSub').textContent = `لانتهاء ${l0.exp} · أقرب العقود للسعر بسعر $${cap} وتحت`;
  $('#dkPickNote').textContent = `أسعار العقود والدلتا من لقطة Cboe ${D.stamp} نيويورك (متأخرة ~15 دقيقة)، و"يحتاج حركة" محسوبة من ${window.SPAX_LIVE && px !== l0.spot ? 'السعر الحي ≈ SPX ' + num(px, 1) : 'سعر اللقطة ' + num(px, 1)}. تكلفة العقد = السعر × 100. التعادل = السترايك ± السعر عند الانتهاء. "+$ لو 10 نقاط" تقدير تقريبي من الدلتا الحالية. تأكد من السعر عند وسيطك قبل أي صفقة. قراءة للبيانات، مو توصية.`;
}
function render() {
  const D = A.D, l0 = D.levels[St.i] || D.levels[0], lv = keyLevels(l0), T = D.today;
  const LC = liveCtx(l0), l = LC ? LC.l : l0, b = LC ? liveBias(l, LC.LV) : A.calcBias(l0);
  const word = b.cls === 'p' ? 'بوت' : b.cls === 'c' ? 'كول' : b.n ? 'متردد' : '—';
  const col = b.cls === 'p' ? C.r : b.cls === 'c' ? C.g : C.y;
  $('#dkStamp').textContent = 'لقطة ' + D.stamp + ' نيويورك · متأخرة ~15 دقيقة';
  $('#dkSmTime').textContent = (D.stamp.split(' ')[1] || '') + ' نيويورك';
  const live = T && T.src && T.src !== 'Cboe' && T.last;   // السعر الحين وقت التحديث (Yahoo/CNBC)
  const px = live ? T.last : l0.spot;
  const chg = T ? px - T.prev : null;
  if (live) $('#dkStamp').textContent += ' · السعر من ' + T.src + ' ' + T.time + ' نيويورك';
  if (LC) $('#dkStamp').textContent += ' · الميل محسوب على السعر الحي';
  $('#dkTick').innerHTML = [
    LC ? ['SPX ≈', num(l.spot, 1), T ? `<span style="color:${l.spot >= T.prev ? C.g : C.r}">${l.spot >= T.prev ? '+' : ''}${num((l.spot - T.prev) / T.prev * 100, 2)}%</span>` : ''] :
    ['SPX', num(px, 2), T ? `<span style="color:${chg >= 0 ? C.g : C.r}">${chg >= 0 ? '+' : ''}${num(chg, 2)} (${num(chg / T.prev * 100, 2)}%)</span>` : ''],
    ['الحركة المتوقعة', '±' + num(l.straddle, 1), ''], ['الجاما الكلية', num(l.total_gex_b, 2) + 'B', ''],
    ['بوت/كول', num(l.pc_oi, 2), ''], ['الميل', word, '']].map(([k, v, x]) => `<div>${esc(k)}<b>${esc(v)} ${x}</b></div>`).join('');
  const hero = $('#dkHero'); hero.classList.toggle('up', b.cls === 'c');
  $('#dkDec').textContent = word; $('#dkDec').style.color = col;
  $('#dkScore').textContent = `${b.res} · ${b.sc > 0 ? '+' : ''}${b.sc} من ${b.n} علامات`;
  $('#dkKnob').style.left = (b.n ? 50 - b.sc / b.n * 50 : 50) + '%';
  if (!window.SPAX_LIVE) {
  $('#dkPrice').textContent = num(px, 2);
  $('#dkChg').innerHTML = T ? `<span style="color:${chg >= 0 ? C.g : C.r}">${chg >= 0 ? '+' : ''}${esc(num(chg, 2))} (${esc(num(chg / T.prev * 100, 2))}%)</span> عن إغلاق أمس` : '';
  } else if (window.spaxHero) window.spaxHero();
  $('#dkExp').innerHTML = D.levels.map((r, i) => `<button type="button" data-i="${i}" aria-pressed="${i === St.i}">${esc(r.exp.slice(5).replace('-', '/'))}${i ? '' : ' · الأقرب'}</button>`).join('');
  $('#dkSig').innerHTML = b.why.map((w, i) => { const s = b.ws[i]; return `<div><em style="color:${s > 0 ? C.g : s < 0 ? C.r : C.m}">${s > 0 ? '▲' : s < 0 ? '▼' : '•'}</em><span><b>${esc(w)}</b><small>${s > 0 ? 'مع الصعود' : s < 0 ? 'مع الهبوط' : 'محايد'}</small></span></div>`; }).join('');
  $('#dkMapSub').textContent = (CN.bars.length && window.SPAX_LIVE && window.SPAX_LIVE.basis != null && $('#dkShowCnd')?.checked ? `الشموع: 5د من السعر الحي SPX500 (TradingView) ليوم ${CN.day} + الفرق = SPX · ` : '') + `لانتهاء ${l.exp} · الأعمدة: ${[St.vol && 'حجم اليوم', St.oi && 'الفائدة المفتوحة (الأفتح)'].filter(Boolean).join(' + ') || 'مخفية'} (يمين: سعر الكول · يسار: سعر البوت · الأشرطة: فوق السعر حجم الكول وتحت السعر حجم البوت)` + (window.SPAX_LIVE ? (' · الخط السماوي = SPX التقديري = سعر SPX500 الحي + الفرق' + (window.SPAX_LIVE.basis != null ? ' (' + (window.SPAX_LIVE.basis >= 0 ? '+' : '') + window.SPAX_LIVE.basis.toFixed(1) + ')' : '') + '، لأن الجدران على SPX · الخط الباهت = سعر آخر لقطة') : '');
  drawMap(l0, lv);
  drawPicks(l0, l, b);
  $('#dkRng').textContent = l0.straddle ? num(l0.spot - l0.straddle, 1) + ' – ' + num(l0.spot + l0.straddle, 1) : '—';
  $('#dkEm').textContent = '±' + num(l.straddle, 1);
  $('#dkSR').textContent = num(l.put_wall) + ' / ' + num(l.call_wall);
  $('#dkRings').innerHTML = ring('الجاما (B)', num(l.total_gex_b, 1), Math.abs(l.total_gex_b) / 20, l.total_gex_b < 0 ? C.r : C.g) + ring('بوت/كول مفتوح', num(l.pc_oi, 2), l.pc_oi / 3, C.y) + ring('بوت/كول حجم', num(l.pc_vol, 2), l.pc_vol / 3, C.y) + ring('الدلتا (B)', num(l.net_dex_b, 1), Math.abs(l.net_dex_b) / 50, l.net_dex_b < 0 ? C.r : C.g);
  const un = D.contracts.filter((r) => r.exp === l.exp && r.volume > r.oi && r.volume >= 500 && r.premium_k >= 100).sort((a, c) => c.premium_k - a.premium_k).slice(0, 12);
  $('#dkUn').innerHTML = un.length ? un.map((r) => `<tr><td style="color:${r.type === 'Call' ? C.g : C.r}">${r.type === 'Call' ? 'كول' : 'بوت'} ${num(r.strike)}</td><td>${num(r.volume)}</td><td>${num(r.oi)}</td><td>${r.vol_oi == null ? '—' : num(r.vol_oi, 1)}</td><td>${num(r.premium_k / 1000, 1)}M$</td><td dir="ltr">${(r.dist > 0 ? '+' : '') + num(r.dist)}</td></tr>`).join('') : '<tr><td colspan="6" class="dk-mut">ما فيه نشاط غير عادي لهذا الانتهاء.</td></tr>';
  $('#dkLv').innerHTML = lv.map((x) => { const d = x.p - l.spot; return `<tr><td dir="ltr" style="text-align:end">${num(x.p, x.p % 1 ? 1 : 0)}</td><td style="color:${kindColor(x.kind)}">${esc(x.name)}</td><td dir="ltr" style="text-align:end;color:${d >= 0 ? C.r : C.g}">${(d >= 0 ? '+' : '') + num(d, 1)}</td></tr>`; }).join('');
  // التحليل الذكي
  const dn = b.why.filter((_, i) => b.ws[i] < 0), upw = b.why.filter((_, i) => b.ws[i] > 0), nu = b.why.filter((_, i) => b.ws[i] === 0);
  const inEM = !!l.straddle;
  $('#dkSum').textContent = b.res; $('#dkSum').style.color = col;
  $('#dkSumBox').className = 'dk-box ' + (b.cls === 'c' ? 'g' : b.cls === 'p' ? 'r' : '');
  const pos = (() => {
    const s = l.spot, cw = l.call_wall, pw = l.put_wall, f1 = (v) => num(Math.abs(v), 1);
    if (cw == null || pw == null) return '';
    if (s > cw) return `السعر ${LC ? 'الحي ' : ''}≈ ${num(s, 1)} فوق جدار الكول ${num(cw)} بـ ${f1(s - cw)} نقطة.`;
    if (s < pw) return `السعر ${LC ? 'الحي ' : ''}≈ ${num(s, 1)} تحت جدار البوت ${num(pw)} بـ ${f1(pw - s)} نقطة.`;
    return `السعر ${LC ? 'الحي ' : ''}≈ ${num(s, 1)} بين جدار البوت ${num(pw)} (−${f1(s - pw)}) وجدار الكول ${num(cw)} (+${f1(cw - s)}).`;
  })();
  $('#dkSumTxt').textContent = b.n ? `${pos} ${dn.length} علامات مع الهبوط و${upw.length} مع الصعود.${LC ? '' : ' (من آخر لقطة)'}` : 'ما فيه بيانات كافية.';
  const li = (arr) => arr.length ? arr.map((w) => `<li>${esc(w)}</li>`).join('') : '<li style="list-style:none">ما فيه</li>';
  $('#dkDown').innerHTML = li(dn); $('#dkUp').innerHTML = li(upw);
  $('#dkNeu').innerHTML = li(nu.concat(inEM ? ['النطاق المتوقع: ' + num(l0.spot - l0.straddle, 1) + ' – ' + num(l0.spot + l0.straddle, 1)] : []));
  // السيناريوهات
  const above = lv.filter((x) => x.p > l.spot && x.kind !== 'day').sort((a, c) => a.p - c.p), below = lv.filter((x) => x.p < l.spot && x.kind !== 'day').sort((a, c) => c.p - a.p);
  const sc = (cls, title, trg, tg, cond) => `<div class="dk-box ${cls}"><span class="${cls === 'g' ? 'dk-g' : 'dk-r'}">${title}</span><b>${trg ? esc(num(trg.p, trg.p % 1 ? 1 : 0)) : '—'}</b><small class="dk-mut">${trg ? esc(cond + ' ' + trg.name) : 'ما فيه مستوى'}</small><div class="t">${tg.map((x) => `<span>${esc(num(x.p, x.p % 1 ? 1 : 0))}</span>`).join('')}</div><small class="dk-mut">${tg.length ? 'الأهداف' : ''}</small></div>`;
  $('#dkScen').innerHTML = sc('g', 'سيناريو الصعود', above[0], above.slice(1, 3), 'ثبات فوق') + sc('r', 'سيناريو الهبوط', below[0], below.slice(1, 3), 'كسر تحت');
  calcFill();
}


/* ---------- حاسبة العقود (من أرقام يكتبها المستخدم + آخر لقطة) ---------- */
const CS = {type: 'Call', exp: null, k: null, edited: false, stamp: null};
const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
(() => { const q = ls('spx_cc_q'), a = ls('spx_cc_ac'); if (q) $('#ccQ').value = q; if (a != null && a !== '') $('#ccAc').value = a; })();
const ccRows = () => A.D.contracts.filter((r) => r.exp === CS.exp && r.type === CS.type && r.mid > 0);
const ccLv = () => A.D.levels.find((r) => r.exp === CS.exp) || A.D.levels[0];
function calcFill() {
  const D = A.D; if (!D || !D.levels || !D.levels.length) return;
  const fresh = CS.stamp !== D.stamp; CS.stamp = D.stamp;
  if (!CS.exp || !D.levels.some((r) => r.exp === CS.exp)) CS.exp = D.levels[0].exp;
  $('#ccExp').innerHTML = D.levels.map((r) => `<option value="${esc(r.exp)}"${r.exp === CS.exp ? ' selected' : ''}>${esc(r.exp.slice(5).replace('-', '/'))}</option>`).join('');
  ccStrikes(); if (fresh && !CS.edited) ccPrice(); calc();
}
function ccStrikes() {
  const l = ccLv(), call = CS.type === 'Call', rows = ccRows().filter((r) => Math.abs(r.strike - l.spot) <= l.spot * 0.04).sort((a, b) => a.strike - b.strike);
  if (!rows.length) { $('#ccK').innerHTML = ''; CS.k = null; return; }
  if (CS.k == null || !rows.some((r) => r.strike === CS.k)) {   // أول عقد خارج السعر بسعر $5 وتحت
    const otm = rows.filter((r) => (call ? r.strike >= l.spot : r.strike <= l.spot) && r.mid <= 5).sort((a, b) => Math.abs(a.strike - l.spot) - Math.abs(b.strike - l.spot));
    CS.k = (otm[0] || rows.reduce((a, r) => Math.abs(r.strike - l.spot) < Math.abs(a.strike - l.spot) ? r : a)).strike; CS.edited = false;
  }
  $('#ccK').innerHTML = rows.map((r) => `<option value="${r.strike}"${r.strike === CS.k ? ' selected' : ''}>${esc(num(r.strike))}</option>`).join('');
}
function ccPrice() { const r = ccRows().find((q) => q.strike === CS.k); $('#ccPx').value = r ? (+r.mid).toFixed(2) : ''; CS.edited = false; $('#ccPxH').textContent = 'متأخر ~15د · عدّله لسعر دراية'; }
function calc() {
  const l = ccLv(), call = CS.type === 'Call', K0 = CS.k, px = +$('#ccPx').value, q = Math.max(1, Math.round(+$('#ccQ').value || 1)), ac = +$('#ccAc').value;
  $('#ccSpot').textContent = `سعر SPX وقت اللقطة ${num(l.spot, 2)} · لقطة ${A.D.stamp} نيويورك`;
  if (K0 == null || !(px > 0)) { $('#ccRes').innerHTML = '<div style="grid-column:1/-1"><span>اكتب سعر العقد عشان تطلع النتيجة.</span></div>'; $('#ccTab').innerHTML = ''; $('#ccWarn').hidden = true; return; }
  const cost = px * 100 * q, be = call ? K0 + px : K0 - px, need = be - l.spot, risk = ac > 0 ? cost / ac * 100 : null;
  const box = (t, v, c) => `<div><span>${t}</span><b style="color:${c}">${v}</b></div>`;
  $('#ccRes').innerHTML = box('التكلفة = أقصى خسارة', '$' + esc(num(cost)), C.r) + box('نقطة التعادل', esc(num(be, 2)), C.w) +
    box(call ? 'يحتاج SPX يطلع' : 'يحتاج SPX ينزل', `${need > 0 ? '+' : need < 0 ? '−' : ''}${esc(num(Math.abs(need), 1))} نقطة`, C.y) + box('المخاطرة من حسابك', risk == null ? '—' : esc(num(risk, 1)) + '%', risk != null && risk > 2 ? C.r : C.g);
  $('#ccWarn').hidden = !(risk > 2); $('#ccWarn').textContent = '⚠ المخاطرة فوق 2% من حسابك';
  const r25 = (v, up) => up ? Math.ceil(v / 25) * 25 : Math.floor(v / 25) * 25;
  const e1 = call ? r25(be + 1, true) : r25(be - 1, false), pts = call ? [K0 - 30, K0, be, e1, e1 + 25] : [K0 + 30, K0, be, e1, e1 - 25];
  $('#ccTab').innerHTML = [...new Set(pts.map((v) => +v.toFixed(2)))].map((S) => {
    const pl = Math.round(((call ? Math.max(S - K0, 0) : Math.max(K0 - S, 0)) - px) * 100 * q * 100) / 100;
    const c = pl > 0 ? C.g : pl < 0 ? C.r : C.m, tag = Math.abs(S - be) < 1e-9 ? ' <span style="font-weight:400;color:#8f9bb0;font-size:11px">(التعادل)</span>' : '';
    return `<tr><td>${esc(num(S, S % 1 ? 2 : 0))}${tag}</td><td style="color:${c}">${pl > 0 ? '+' : pl < 0 ? '−' : ''}$${esc(num(Math.abs(pl)))}</td></tr>`;
  }).join('');
}
$('#ccType').addEventListener('change', (e) => { if (!A) return; CS.type = e.target.value; CS.k = null; ccStrikes(); ccPrice(); calc(); });
$('#ccExp').addEventListener('change', (e) => { if (!A) return; CS.exp = e.target.value; CS.k = null; ccStrikes(); ccPrice(); calc(); });
$('#ccK').addEventListener('change', (e) => { if (!A) return; CS.k = +e.target.value; ccPrice(); calc(); });
$('#ccPx').addEventListener('input', () => { if (!A) return; CS.edited = true; $('#ccPxH').textContent = 'سعرك أنت (مو من اللقطة)'; calc(); });
['#ccQ', '#ccAc'].forEach((id) => $(id).addEventListener('input', () => { if (!A) return; ls(id === '#ccQ' ? 'spx_cc_q' : 'spx_cc_ac', $(id).value); calc(); }));
/* ---------- الأحداث ---------- */
$('#dkExp').addEventListener('click', (e) => { const bt = e.target.closest('button'); if (!bt || !A) return; St.i = +bt.dataset.i; render(); });
$('#dkPickD').addEventListener('click', (e) => { const bt = e.target.closest('button'); if (!bt || !A) return; St.pd = +bt.dataset.d; $('#dkPickD').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === bt))); render(); });
$('#dkRange').addEventListener('click', (e) => { const bt = e.target.closest('button'); if (!bt || !A) return; St.range = +bt.dataset.r; $('#dkRange').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === bt))); render(); });
$('#dkMode').addEventListener('click', (e) => { const bt = e.target.closest('button'); if (!bt || !A) return; const k = bt.dataset.m; St[k] = !St[k]; bt.setAttribute('aria-pressed', String(St[k])); render(); });
$('#dkLvB').addEventListener('click', (e) => { const bt = e.target.closest('button'); if (!bt || !A) return; const k = bt.dataset.g; St.lv[k] = St.lv[k] ? 0 : 1; bt.setAttribute('aria-pressed', String(!!St.lv[k])); render(); });
['#dkShowCnd', '#dkShowBars', '#dkShowEM'].forEach((id) => $(id).addEventListener('change', () => A && render()));
$('#dkBurger').addEventListener('click', () => $('#dkSide').classList.toggle('open'));
$('#dkSide').addEventListener('click', (e) => { if (e.target.closest('a')) $('#dkSide').classList.remove('open'); });
const cp = (btn, key) => $(btn).addEventListener('click', async () => { const t = A?.tv?.[key]; try { if (!t) throw 0; await navigator.clipboard.writeText(t); $('#dkCpMsg').textContent = 'تم النسخ ✓'; } catch (e) { $('#dkCpMsg').textContent = 'النسخ ما اشتغل: افتح قسم المؤشر وانسخ من هناك.'; } });
cp('#dkCpLine', 'line'); cp('#dkCpCode', 'code');
let rz; new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => A && !$('#deskView').hidden && render(), 120); }).observe($('#dkMap'));

/* ---------- محلل سباكس (Claude) ---------- */
let SAMPLE = null, aiHist = [], aiBusy = null;
const lvOf = (exp) => { const D = A.D; return D.levels.find((r) => r.exp === exp) || D.levels[St.i] || D.levels[0]; };
const AI_RULES = `أنت "محلل سباكس"، تشرح بيانات عقود SPX لمتداول سعودي. القواعد:
- جاوب باللهجة السعودية وباختصار (حتى 8 أسطر)، وبدون جداول markdown.
- استخدم الأدوات تجيب الأرقام. لا تخترع أي رقم، وإذا شي مو موجود في الأدوات قل إنه مو متوفر.
- اذكر وقت اللقطة مرة وحدة (البيانات لقطة متأخرة ~15 دقيقة، مو مباشرة).
- لا تعطي توصية شراء أو بيع أو دخول أو خروج. اشرح البيانات والسيناريوهات بس، واختم بـ "مو توصية".
- الحجم ما يبيّن إذا الصفقة شراء أو بيع، فلا تستنتج اتجاه من الحجم لحاله.`;
/* ---------- الفني والأنماط من الإغلاقات اليومية (Cboe) ---------- */
let DAILY = null;
const loadDaily = () => DAILY ? Promise.resolve(DAILY) : fetch((window.SPAX_DATA || 'data/') + 'spx_daily.json?t=' + Date.now(), {cache: 'no-store'}).then((r) => r.ok ? r.json() : null).then((d) => (DAILY = d)).catch(() => null);
const r2 = (v, d = 2) => v == null || !isFinite(v) ? null : +v.toFixed(d);
function tech(d) {
  if (!d || !d.closes || d.closes.length < 30) return {error: 'ما فيه إغلاقات كافية'};
  const rows = d.closes.slice(), t = d.today;
  if (t && t.last && (!rows.length || rows[rows.length - 1][0] < t.date)) {
    // إغلاق آخر جلسة لو ناقص من ملف الإغلاقات (نرجع يوم عمل قبل اليوم)
    if (t.prev && rows.length && Math.abs(rows[rows.length - 1][1] - t.prev) > 0.5) { const pd = new Date(t.date + 'T12:00:00Z'); do pd.setUTCDate(pd.getUTCDate() - 1); while ([0, 6].includes(pd.getUTCDay())); const ps = pd.toISOString().slice(0, 10); if (ps > rows[rows.length - 1][0]) rows.push([ps, t.prev]); }
    rows.push([t.date, t.last]);
  }
  const c = rows.map((r) => r[1]), n = c.length, last = c[n - 1];
  const sma = (k) => n >= k ? c.slice(n - k).reduce((a, b) => a + b, 0) / k : null;
  let g = 0, l = 0;                                  // RSI 14 (Wilder)
  for (let i = 1; i < n; i++) { const ch = c[i] - c[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0); if (i <= 14) { g += up / 14; l += dn / 14; } else { g = (g * 13 + up) / 14; l = (l * 13 + dn) / 14; } }
  const rsi = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  const lr = c.slice(1).map((v, i) => Math.log(v / c[i])), w = lr.slice(-20), mu = w.reduce((a, b) => a + b, 0) / w.length;
  const vol20 = Math.sqrt(w.reduce((a, b) => a + (b - mu) ** 2, 0) / (w.length - 1)) * Math.sqrt(252) * 100;
  const chg = (k) => n > k ? (last / c[n - 1 - k] - 1) * 100 : null;
  const hi = Math.max(...c), lo = Math.min(...c);
  let streak = 0; for (let i = n - 1; i > 0; i--) { const s0 = Math.sign(c[i] - c[i - 1]); if (!streak) streak = s0; else if (Math.sign(streak) === s0) streak += s0; else break; }
  const DN = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'], wd = {};
  for (let i = 1; i < n; i++) { const day = new Date(rows[i][0] + 'T12:00:00Z').getUTCDay(), ret = (c[i] / c[i - 1] - 1) * 100; (wd[day] = wd[day] || []).push(ret); }
  const weekday = Object.keys(wd).sort().map((k) => ({day: DN[k], days: wd[k].length, avg_change_pct: r2(wd[k].reduce((a, b) => a + b, 0) / wd[k].length, 3), up_ratio_pct: r2(wd[k].filter((x) => x > 0).length / wd[k].length * 100, 0)}));
  const lv = A && A.D ? lvOf() : null, em = lv ? +lv.straddle : null;
  const today = t ? {date: t.date, time_ny: t.time, open: t.open, high: t.high, low: t.low, last: t.last, prev_close: t.prev, gap_pts: r2(t.open - t.prev), change_pts: r2(t.last - t.prev), range_pts: r2(t.high - t.low), range_vs_expected_move_pct: em ? r2((t.high - t.low) / (2 * em) * 100, 0) : null} : null;
  return {source: 'إغلاقات SPX اليومية من Cboe + شمعة اليوم من لقطة متأخرة ~15 دقيقة', days: n, last, sma20: r2(sma(20)), sma50: r2(sma(50)), sma200: r2(sma(200)), rsi14: r2(rsi, 1), realized_vol_20d_pct: r2(vol20, 1), change_pct: {d1: r2(chg(1)), d5: r2(chg(5)), d20: r2(chg(20))}, high_52w: hi, low_52w: lo, from_high_pct: r2((last / hi - 1) * 100), streak_days: streak, weekday_pattern: weekday, today, note: 'ما فيه شموع داخل اليوم ولا حجم للمؤشر نفسه: الفني على الإغلاقات اليومية بس'};
}
async function packet() {
  const D = A.D, tc = tech(await loadDaily());
  return {generated_at_ny: D.stamp, levels: D.levels.map((l) => ({exp: l.exp, spot: l.spot, call_wall: l.call_wall, put_wall: l.put_wall, magnet: l.magnet, max_pain: l.max_pain, gamma_flip: l.sim_flip, expected_move: l.straddle, total_gex_b: l.total_gex_b, regime: l.regime, pc_oi: l.pc_oi, pc_vol: l.pc_vol, net_dex_b: l.net_dex_b})),
    bias: (() => { const b = A.calcBias(lvOf()); return {result: b.res, score: b.sc, of: b.n, signals: b.why}; })(),
    key_levels: keyLevels(lvOf()).map((x) => ({price: x.p, name: x.name})), technicals: tc};
}
const aiTools = () => [
  {name: 'technicals', description: 'الفني والأنماط الزمنية من إغلاقات SPX اليومية (~سنة): المتوسطات 20/50/200، RSI 14، التذبذب المحقق 20 يوم، التغير 1/5/20 يوم، أعلى وأدنى سنة، عدد الأيام المتتالية صعود/نزول، نمط أيام الأسبوع (متوسط التغير ونسبة أيام الصعود)، وشمعة اليوم (فجوة الافتتاح، المدى مقارنة بالحركة المتوقعة).', execute: async () => tech(await loadDaily())},
  {name: 'snapshot', description: 'ملخص اللقطة: وقتها، والانتهاءات المتاحة، وشمعة اليوم (افتتاح/أعلى/أدنى/آخر/إغلاق أمس)، والانتهاء المختار في الشاشة.', execute: () => ({time_ny: A.D.stamp, expiries: A.D.levels.map((r) => r.exp), selected: (A.D.levels[St.i] || A.D.levels[0]).exp, today: A.D.today || null})},
  {name: 'levels', description: 'مستويات انتهاء معيّن: السعر، جدار الكول، جدار البوت، المغناطيس، Max Pain، انقلاب الجاما، الحركة المتوقعة (straddle)، الجاما الكلية بالمليار، بوت/كول، الدلتا.', inputSchema: {type: 'object', properties: {exp: {type: 'string', description: 'YYYY-MM-DD، اختياري'}}}, execute: ({exp} = {}) => { const l = lvOf(exp); return {exp: l.exp, spot: l.spot, call_wall: l.call_wall, put_wall: l.put_wall, magnet: l.magnet, max_pain: l.max_pain, gamma_flip: l.sim_flip, expected_move: l.straddle, total_gex_billion: l.total_gex_b, regime: l.regime, pc_oi: l.pc_oi, pc_volume: l.pc_vol, net_delta_billion: l.net_dex_b}; }},
  {name: 'bias', description: 'ميل السوق (كول/بوت/متردد) وعلاماته الخمس مع إشارة كل علامة (+1 كول، -1 بوت، 0 محايد).', inputSchema: {type: 'object', properties: {exp: {type: 'string'}}}, execute: ({exp} = {}) => { const b = A.calcBias(lvOf(exp)); return {result: b.res, score: b.sc, of: b.n, signals: b.why.map((w, i) => ({text: w, sign: b.ws[i]}))}; }},
  {name: 'key_levels', description: 'قائمة المستويات المهمة مرتبة بالسعر مع نوعها.', inputSchema: {type: 'object', properties: {exp: {type: 'string'}}}, execute: ({exp} = {}) => keyLevels(lvOf(exp)).map((x) => ({price: x.p, name: x.name}))},
  {name: 'strikes', description: 'بيانات السترايكات في نطاق: الفائدة المفتوحة والحجم للكول والبوت وصافي GEX بالمليون. أقصى 40 سترايك.', inputSchema: {type: 'object', properties: {exp: {type: 'string'}, from: {type: 'number'}, to: {type: 'number'}}, required: ['from', 'to']}, execute: ({exp, from, to}) => { const l = lvOf(exp); return A.D.strikes.filter((r) => r.exp === l.exp && r.strike >= from && r.strike <= to).slice(0, 40).map((r) => ({strike: r.strike, call_oi: r.call_oi, put_oi: r.put_oi, call_vol: r.call_vol, put_vol: r.put_vol, net_gex_m: r.net_gex})); }},
  {name: 'unusual', description: 'أكبر العقود اللي حجمها اليوم أكبر من فائدتها المفتوحة (حجم ≥ 500، بريميوم ≥ 100 ألف$).', inputSchema: {type: 'object', properties: {exp: {type: 'string'}}}, execute: ({exp} = {}) => { const l = lvOf(exp); return A.D.contracts.filter((r) => r.exp === l.exp && r.volume > r.oi && r.volume >= 500 && r.premium_k >= 100).sort((a, b) => b.premium_k - a.premium_k).slice(0, 8).map((r) => ({type: r.type, strike: r.strike, volume: r.volume, oi: r.oi, mid: r.mid, delta: r.delta, premium_k: r.premium_k})); }}
];
function aiMsg(cls, text) { const d = document.createElement('div'); d.className = 'ai-m ' + cls; d.textContent = text; $('#aiLog').appendChild(d); $('#aiLog').scrollTop = 1e6; return d; }
async function aiAsk(q) {
  q = (q || '').trim(); if (!q || !SAMPLE || !A) return;
  if (aiBusy) { aiBusy.abort(); }
  aiMsg('ai-u', q); const out = aiMsg('ai-a', 'يفكر…'); $('#aiIn').value = '';
  aiHist.push({role: 'user', content: (aiHist.length ? '' : AI_RULES + '\n\nسؤال المستخدم: ') + q});
  const ctl = new AbortController(); aiBusy = ctl; $('#aiSend').disabled = true;
  try {
    const r = await SAMPLE(aiHist.slice(-12), {tools: aiTools(), signal: ctl.signal, cache: false, onText: ({text}) => { out.textContent = text; $('#aiLog').scrollTop = 1e6; }});
    out.textContent = r.text || 'ما وصلني جواب.'; aiHist.push({role: 'assistant', content: r.text || ''});
  } catch (e) {
    aiHist.pop();
    out.textContent = e?.code === 'rate_limited' ? 'وصلت حد الأسئلة مؤقتاً. جرّب بعد شوي.' : e?.code === 'not_granted' ? 'المحلل غير متاح في هذا العرض.' : (e?.name === 'AbortError' ? 'انلغى.' : 'صار خطأ، جرّب مرة ثانية.');
    if (e?.code === 'not_granted') $('#aiCard').hidden = true;
  }
  if (aiBusy === ctl) aiBusy = null; $('#aiSend').disabled = false;
}
$('#aiForm').addEventListener('submit', (e) => { e.preventDefault(); aiAsk($('#aiIn').value); });
$('#aiChips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) aiAsk(b.dataset.q || b.textContent); });
$('#aiCopy').addEventListener('click', async () => {
  if (!A) return; const txt = 'حزمة بيانات SPX من سباكس (JSON) · مو توصية\n' + JSON.stringify(await packet(), null, 1);
  try { await navigator.clipboard.writeText(txt); $('#aiCopy').textContent = '✓ انسخت'; } catch (e) { $('#aiCopy').textContent = 'ما قدرت أنسخ'; }
  setTimeout(() => ($('#aiCopy').textContent = '📋 انسخ حزمة البيانات'), 2000);
});
if (window.claude?.use) window.claude.use('sample').then((s) => { SAMPLE = s; $('#aiCard').hidden = !s; }).catch(() => {});
window.addEventListener('spaxdata', () => { A = window.SPAX; if (A && A.D) render(); });
window.addEventListener('spaxlive', () => { if (A && A.D && !$('#deskView').hidden) render(); });
if (window.SPAX && window.SPAX.D) { A = window.SPAX; render(); }
}
