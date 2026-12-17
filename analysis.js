const SPAX_DATA = window.SPAX_DATA || 'data/';
{
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (v, d = 0) => (v == null || v === '' || isNaN(+v)) ? '—' : (+v).toLocaleString('en-US', {minimumFractionDigits: d, maximumFractionDigits: d});
const S = {exp: null, range: 0.02, oi: 'vol', dex: 'vol_dex', sk: 'volume', sd: -1};
let D = null;

/* ---------- أدوات الرسم ---------- */
function niceTicks(lo, hi, n = 5) {
  const span = hi - lo || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => x >= step0) || mag * 10;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
  for (let v = a; v <= b + step / 2; v += step) t.push(+v.toFixed(10));
  return t;
}
const short = (v) => { const a = Math.abs(v); return a >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : a >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K' : String(+v.toFixed(2)); };
function tipFor(box) { let t = box.querySelector('.tipx'); if (!t) { t = document.createElement('div'); t.className = 'tipx'; t.hidden = true; box.appendChild(t); } return t; }
function place(box, t, ev, lines) {
  t.replaceChildren(); lines.forEach((l, i) => { const d = document.createElement(i ? 'div' : 'b'); d.textContent = l; t.appendChild(d); if (!i) d.style.display = 'block'; });
  const b = box.getBoundingClientRect(); t.hidden = false; let x = ev.clientX - b.left + 12; const w = t.offsetWidth; if (x + w > b.width) x = Math.max(0, x - w - 24);
  t.style.left = x + 'px'; t.style.top = Math.max(0, ev.clientY - b.top - 10) + 'px';
}
// frame: يرجع مقاييس ومحاور
function frame(box, xs, yvals, fmt, zero) {
  const W = box.clientWidth || 600, H = box.clientHeight || 300, m = {t: 22, r: 10, b: 30, l: W < 420 ? 42 : 54};
  let lo = Math.min(...yvals), hi = Math.max(...yvals); if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); } if (lo === hi) { lo -= 1; hi += 1; }
  const ticks = niceTicks(lo, hi); lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
  const y = (v) => m.t + (H - m.t - m.b) * (hi - v) / (hi - lo);
  let g = '';
  ticks.forEach((t) => { g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" style="stroke:var(--line)"/><text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end" font-size="12" style="fill:var(--mut)">${esc(fmt(t))}</text>`; });
  return {W, H, m, y, g};
}
function bars(box, rows, spot, series, fmt, tip) {
  if (!rows.length) { box.innerHTML = '<p class="mut">ما فيه بيانات.</p>'; return; }
  const vals = rows.flatMap((r) => series.map((s) => s.v(r)));
  const {W, H, m, y, g} = frame(box, null, vals, fmt, true);
  const n = rows.length, bw = (W - m.l - m.r) / n, x = (i) => m.l + i * bw;
  let out = g;
  series.forEach((s) => rows.forEach((r, i) => { const v = s.v(r); out += `<rect x="${x(i) + bw * 0.12}" width="${Math.max(1, bw * 0.76)}" y="${Math.min(y(v), y(0))}" height="${Math.abs(y(v) - y(0))}" style="fill:${s.c(r)}"/>`; }));
  out += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}" style="stroke:var(--mut)"/>`;
  const every = Math.max(1, Math.ceil(n / Math.floor((W - m.l) / 48)));
  rows.forEach((r, i) => { if (i % every === 0) out += `<text x="${x(i) + bw / 2}" y="${H - 10}" text-anchor="middle" font-size="12" style="fill:var(--mut)">${esc(num(r.strike))}</text>`; });
  const k0 = rows[0].strike, k1 = rows[n - 1].strike;
  if (spot >= k0 && spot <= k1) { const px = x(0) + bw / 2 + (spot - k0) / (k1 - k0 || 1) * (x(n - 1) - x(0)); out += `<line x1="${px}" x2="${px}" y1="${m.t}" y2="${H - m.b}" style="stroke:var(--ink)" stroke-dasharray="4 3"/><text x="${px}" y="${m.t - 6}" text-anchor="middle" font-size="12" style="fill:var(--ink)">${esc(num(spot))}</text>`; }
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="رسم أعمدة لكل سترايك">${out}</svg>`;
  const svg = box.querySelector('svg'), t = tipFor(box);
  svg.onpointermove = (ev) => { const b = svg.getBoundingClientRect(); const i = Math.floor((ev.clientX - b.left - m.l) / bw); if (i < 0 || i >= n) { t.hidden = true; return; } place(box, t, ev, ['سترايك ' + num(rows[i].strike), ...tip(rows[i])]); };
  svg.onpointerleave = () => { t.hidden = true; };
}
function lines(box, groups, marks, fmt, zero, tip) {
  const pts = groups.flatMap((g) => g.pts);
  if (!pts.length) { box.innerHTML = '<p class="mut">ما فيه بيانات.</p>'; return; }
  const {W, H, m, y, g} = frame(box, null, pts.map((p) => p.y), fmt, zero);
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), x = (v) => m.l + (W - m.l - m.r) * (v - x0) / (x1 - x0 || 1);
  let out = g;
  if (zero) out += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}" style="stroke:var(--mut)"/>`;
  niceTicks(x0, x1, Math.max(3, Math.floor(W / 110))).filter((v) => v >= x0 && v <= x1).forEach((v) => { out += `<text x="${x(v)}" y="${H - 10}" text-anchor="middle" font-size="12" style="fill:var(--mut)">${esc(num(v))}</text>`; });
  groups.forEach((gr) => { if (!gr.pts.length) return; out += `<polyline style="fill:none;stroke:${gr.c}" stroke-width="2" points="${gr.pts.map((p) => x(p.x) + ',' + y(p.y)).join(' ')}"/>`; gr.pts.forEach((p) => { out += `<circle cx="${x(p.x)}" cy="${y(p.y)}" r="2.2" style="fill:${gr.c}"/>`; }); });
  let lastX = -1e9, row = 0;
  marks.filter((k) => k.x != null && k.x >= x0 && k.x <= x1).sort((a, b) => a.x - b.x).forEach((k) => {
    row = x(k.x) - lastX < 90 ? row + 1 : 0; lastX = x(k.x);
    out += `<line x1="${x(k.x)}" x2="${x(k.x)}" y1="${m.t}" y2="${H - m.b}" style="stroke:var(--ink)" stroke-dasharray="${k.d || '4 3'}"/><text x="${x(k.x) + (row ? 4 : 0)}" y="${m.t - 6 + row * 24}" text-anchor="${row ? 'start' : 'middle'}" font-size="12" style="fill:var(--ink)">${esc(k.t)}</text>`;
  });
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="رسم خطي">${out}</svg>`;
  const svg = box.querySelector('svg'), t = tipFor(box);
  svg.onpointermove = (ev) => { const b = svg.getBoundingClientRect(); const xv = x0 + (ev.clientX - b.left - m.l) / (W - m.l - m.r) * (x1 - x0); let best = null; pts.forEach((p) => { if (!best || Math.abs(p.x - xv) < Math.abs(best.x - xv)) best = p; }); if (best) place(box, t, ev, tip(best)); };
  svg.onpointerleave = () => { t.hidden = true; };
}

/* ---------- الأقسام ---------- */
const lvl = () => D.levels.find((r) => r.exp === S.exp) || D.levels[0];
function kpis() {
  const l = lvl(), em = [l.spot - l.straddle, l.spot + l.straddle];
  const k = [
    ['السعر', num(l.spot, 2), 'SPX'],
    ['GEX الكلي (مليار$ / 1%)', (l.total_gex_b > 0 ? '+' : '') + num(l.total_gex_b, 2), 'الجاما ' + l.regime, l.total_gex_b < 0 ? 'neg' : 'pos'],
    ['جدار الكول', num(l.call_wall), 'أعلى جاما كول فوق السعر'],
    ['جدار البوت', num(l.put_wall), 'أعلى جاما بوت تحت السعر'],
    ['المغناطيس', num(l.magnet), 'Max Pain ' + num(l.max_pain)],
    ['الحركة المتوقعة', '±' + num(l.straddle, 1), num(em[0], 1) + ' – ' + num(em[1], 1)],
    ['انقلاب الجاما (محاكاة)', l.sim_flip == null ? 'ما فيه' : num(l.sim_flip), 'فوقه تصير الجاما موجبة'],
    ['بوت/كول', num(l.pc_oi, 2), 'بالحجم ' + num(l.pc_vol, 2)],
    ['دلتا المراكز (مليار$)', num(l.net_dex_b, 2), 'دلتا التداول اليوم ' + num(l.vol_dex_b, 2), l.net_dex_b < 0 ? 'neg' : 'pos']
  ];
  $('#aKpi').innerHTML = k.map(([a, b, c, cl]) => `<div><span>${esc(a)}</span><b class="${cl || ''}">${esc(b)}</b><small>${esc(c)}</small></div>`).join('');
}
function calcBias(l) {
  const spot = l.spot, why = [], ws = []; let sc = 0, n = 0;
  const add = (v, txt) => { n++; sc += v; why.push(txt); ws.push(v); };
  if (l.sim_flip != null) add(spot > l.sim_flip ? 1 : -1, spot > l.sim_flip ? 'فوق الانقلاب (' + num(l.sim_flip) + ')' : 'تحت الانقلاب (' + num(l.sim_flip) + ')');
  if (l.net_dex_b) add(l.net_dex_b > 0 ? 1 : -1, 'الدلتا ' + (l.net_dex_b > 0 ? 'موجبة' : 'سالبة') + ' (' + num(l.net_dex_b, 2) + ' مليار)');
  const un = D.contracts.filter((r) => r.exp === l.exp && r.volume > r.oi && r.volume >= 500 && r.premium_k >= 100).sort((a, b) => b.premium_k - a.premium_k).slice(0, 4);
  if (un.length) { const uc = un.filter((r) => r.type === 'Call').reduce((x, r) => x + r.volume, 0), up = un.filter((r) => r.type === 'Put').reduce((x, r) => x + r.volume, 0);
    add(uc > up * 1.5 ? 1 : up > uc * 1.5 ? -1 : 0, uc > up * 1.5 ? 'النشاط غير العادي كول' : up > uc * 1.5 ? 'النشاط غير العادي بوت' : 'النشاط غير العادي متوزع'); }
  if (l.pc_vol != null) add(l.pc_vol < 0.8 ? 1 : l.pc_vol > 1.2 ? -1 : 0, 'بوت/كول بالحجم ' + num(l.pc_vol, 2) + (l.pc_vol < 0.8 ? ' (منخفض)' : l.pc_vol > 1.2 ? ' (مرتفع)' : ' (متوازن)'));
  if (D.today) add(spot > D.today.open ? 1 : -1, (spot > D.today.open ? 'فوق' : 'تحت') + ' افتتاح اليوم (' + num(D.today.open, 2) + ')');
  const atWall = [l.call_wall, l.put_wall].some((w) => w != null && Math.abs(spot - w) <= 3);
  let res, cls;
  if (!n) { res = 'ما فيه بيانات كافية'; cls = ''; }
  else if (atWall && Math.abs(sc) < 3) { res = 'متردد: السعر يختبر جدار'; cls = 'm'; }
  else if (sc >= 2) { res = 'ميل كول'; cls = 'c'; }
  else if (sc <= -2) { res = 'ميل بوت'; cls = 'p'; }
  else { res = 'متردد'; cls = 'm'; }
  return {res, cls, sc, n, why, ws};
}
function bias() {
  const {res, cls, sc, n, why} = calcBias(lvl());
  const el = $('#aBias'); el.className = 'bias ' + cls;
  el.innerHTML = `<b>🧭 الميل: ${esc(res)}</b> <span class="mut">(${sc > 0 ? '+' : ''}${sc} من ${n})</span><ul>${why.map((w) => '<li>' + esc(w) + '</li>').join('')}</ul><div class="small mut">كل علامة +1 كول أو −1 بوت. ميل = 2 أو أكثر بنفس الاتجاه. الحجم ما يبيّن شراء أو بيع، فهذا تلخيص بقواعد، مو توقع مضمون ومو توصية.</div>`;
}
function todayStrip() {
  const l = D.levels[0], b = calcBias(l), lo = l.spot - l.straddle, hi = l.spot + l.straddle;
  const d = new Date(l.exp + 'T12:00:00'); const day = d.toLocaleDateString('ar-SA-u-nu-latn', {weekday: 'long', day: 'numeric', month: 'long'});
  $('#tStamp').textContent = `آخر قراءة: ${day}، الساعة ${(D.stamp.split(' ')[1] || '')} نيويورك (بيانات Cboe متأخرة ~15 دقيقة). لانتهاء ${l.exp}.`;
  const card = (k, v, s, cl) => `<div class="${cl || ''}"><span>${esc(k)}</span><b>${esc(v)}</b><small>${esc(s)}</small></div>`;
  $('#tGrid').innerHTML =
    card('🧭 الميل', b.res, `${b.sc > 0 ? '+' : ''}${b.sc} من ${b.n} علامات`, 'tbias ' + b.cls) +
    card('الحركة المتوقعة', '±' + num(l.straddle, 1), num(lo) + ' – ' + num(hi)) +
    card('جدار الكول', num(l.call_wall), 'مقاومة') +
    card('جدار البوت', num(l.put_wall), 'دعم') +
    card('انقلاب الجاما', l.sim_flip == null ? '—' : num(l.sim_flip), 'الجاما ' + l.regime) +
    card('السعر وقت القراءة', num(l.spot, 2), 'SPX');
}
function strikeRows() { const l = lvl(); return D.strikes.filter((r) => r.exp === l.exp && r.strike >= l.spot * (1 - S.range) && r.strike <= l.spot * (1 + S.range)); }
function charts() {
  const l = lvl(), rows = strikeRows(), call = 'var(--call)', put = 'var(--put)', ok = 'var(--ok)';
  bars($('#cGex'), rows, l.spot, [{v: (r) => r.net_gex, c: (r) => r.net_gex >= 0 ? ok : put}], (v) => short(v * 1e6), (r) => ['صافي GEX: ' + num(r.net_gex, 1) + ' م$', 'كول ' + num(r.call_gex, 1) + ' | بوت ' + num(r.put_gex, 1), 'OI كول/بوت: ' + num(r.call_oi) + ' / ' + num(r.put_oi)]);
  bars($('#cOi'), rows, l.spot, [{v: (r) => r['call_' + S.oi], c: () => call}, {v: (r) => -r['put_' + S.oi], c: () => put}], (v) => short(Math.abs(v)), (r) => ['الحجم كول/بوت: ' + num(r.call_vol) + ' / ' + num(r.put_vol), 'OI كول/بوت: ' + num(r.call_oi) + ' / ' + num(r.put_oi)]);
  bars($('#cDex'), rows, l.spot, [{v: (r) => r[S.dex], c: (r) => r[S.dex] >= 0 ? call : put}], (v) => short(v * 1e6), (r) => ['دلتا حجم اليوم: ' + num(r.vol_dex, 1) + ' م$', 'دلتا المراكز: ' + num(r.net_dex, 1) + ' م$']);
  const prof = D.profile.filter((r) => r.exp === l.exp).map((r) => ({x: r.price, y: r.gex_b}));
  lines($('#cProf'), [{c: call, pts: prof}], [{x: l.spot, t: 'السعر ' + num(l.spot)}, {x: l.sim_flip, t: 'انقلاب ' + num(l.sim_flip), d: '2 2'}], (v) => v + 'B', true,
    (p) => ['لو السعر ' + num(p.x), 'الجاما الكلية: ' + num(p.y, 2) + ' مليار$', p.y < 0 ? 'سالبة: الحركة تتضخم' : 'موجبة: الحركة تنكبح']);
  const lo = l.spot * (1 - S.range), hi = l.spot * (1 + S.range);
  const sk = D.contracts.filter((r) => r.exp === l.exp && r.strike >= lo && r.strike <= hi && r.iv > 0 && r.bid > 0 && ((r.type === 'Put' && r.strike <= l.spot) || (r.type === 'Call' && r.strike >= l.spot))).sort((a, b) => a.strike - b.strike);
  const mk = (t) => sk.filter((r) => r.type === t).map((r) => ({x: r.strike, y: r.iv, r}));
  lines($('#cSkew'), [{c: put, pts: mk('Put')}, {c: call, pts: mk('Call')}], [{x: l.spot, t: 'السعر ' + num(l.spot)}], (v) => v + '%', false,
    (p) => [(p.r.type === 'Call' ? 'كول ' : 'بوت ') + num(p.x), 'IV: ' + num(p.y, 1) + '%', 'Mid ' + num(p.r.mid, 2) + ' | دلتا ' + num(p.r.delta, 2)]);
}
function unusual() {
  const u = D.contracts.filter((r) => r.volume > r.oi && r.volume >= 500 && r.premium_k >= 100).sort((a, b) => b.premium_k - a.premium_k).slice(0, 20);
  $('#uRows').innerHTML = u.length ? u.map((r) => `<tr><td>${esc(r.exp)}</td><td style="color:var(${r.type === 'Call' ? '--call' : '--put'})">${r.type === 'Call' ? 'كول' : 'بوت'}</td><td>${num(r.strike)}</td><td dir="ltr">${(r.dist > 0 ? '+' : '') + num(r.dist)}</td><td>${num(r.volume)}</td><td>${num(r.oi)}</td><td>${r.vol_oi == null ? '—' : num(r.vol_oi, 1)}</td><td>${num(r.mid, 2)}</td><td>${num(r.delta, 2)}</td><td>${num(r.premium_k)}</td></tr>`).join('') : '<tr><td colspan="10" class="mut">ما فيه عقود تطابق الشروط.</td></tr>';
}
const COLS = [['type', 'النوع', (v) => v === 'Call' ? 'كول' : 'بوت'], ['strike', 'السترايك', (v) => num(v)], ['dist', 'البعد', (v) => (v > 0 ? '+' : '') + num(v)], ['bid', 'Bid', (v) => num(v, 2)], ['ask', 'Ask', (v) => num(v, 2)], ['mid', 'Mid', (v) => num(v, 2)], ['iv', 'IV%', (v) => num(v, 1)], ['delta', 'دلتا', (v) => num(v, 3)], ['gamma', 'جاما', (v) => num(v, 4)], ['theta', 'ثيتا', (v) => num(v, 2)], ['oi', 'OI', (v) => num(v)], ['volume', 'الحجم', (v) => num(v)], ['vol_oi', 'حجم÷OI', (v) => v == null ? '—' : num(v, 1)], ['gex_m', 'GEX م$', (v) => num(v, 1)], ['premium_k', 'بريميوم ألف$', (v) => num(v)]];
$('#cHead').innerHTML = COLS.map((c) => `<th data-k="${c[0]}">${c[1]}</th>`).join('');
function contracts() {
  const g = (id) => { const v = $(id).value; return v === '' ? null : +v; };
  const ty = $('#fT').value, a = g('#fA'), b = g('#fB'), o = g('#fO'), vo = g('#fV'), d1 = g('#fD1'), d2 = g('#fD2'), ra = g('#fR');
  const l = lvl();
  const rows = D.contracts.filter((r) => r.exp === l.exp && (!ty || r.type === ty) && (a == null || r.strike >= a) && (b == null || r.strike <= b) && (o == null || r.oi >= o) && (vo == null || r.volume >= vo)
    && (d1 == null || Math.abs(r.delta) >= d1) && (d2 == null || Math.abs(r.delta) <= d2) && (!ra || (r.vol_oi != null && r.vol_oi >= ra)));
  rows.sort((x, y) => { const p = x[S.sk], q = y[S.sk]; if (p == null) return 1; if (q == null) return -1; return (p > q ? 1 : p < q ? -1 : 0) * S.sd; });
  const name = COLS.find((c) => c[0] === S.sk)[1];
  $('#cCount').textContent = `${rows.length} عقد لانتهاء ${l.exp}${rows.length > 200 ? '، المعروض أول 200' : ''} — مرتّب حسب ${name} ${S.sd < 0 ? 'تنازلي' : 'تصاعدي'}`;
  $('#cRows').innerHTML = rows.length ? rows.slice(0, 200).map((r) => '<tr>' + COLS.map(([k, , f]) => `<td${k === 'type' ? ` style="color:var(${r.type === 'Call' ? '--call' : '--put'})"` : ''}${k === 'dist' ? ' dir="ltr"' : ''}>${esc(f(r[k]))}</td>`).join('') + '</tr>').join('') : '<tr><td colspan="15" class="mut">ما فيه عقود تطابق الفلاتر.</td></tr>';
}
function heroLevels() {
  const l = D.levels[0];
  window.spaxSetLevels?.({date: l.exp, time: (D.stamp.split(' ')[1] || D.stamp) + ' نيويورك', spot: l.spot, em: l.straddle, call: l.call_wall, put: l.put_wall, magnet: l.magnet, flip: l.sim_flip, regime: l.regime, note: 'لانتهاء ' + l.exp + '. الانقلاب محاكاة: فوقه تصير الجاما موجبة.'});
}
function all() { kpis(); bias(); charts(); contracts(); }

/* ---------- الأحداث ---------- */
$('#aExp').addEventListener('change', (e) => { S.exp = e.target.value; all(); });
$('#aRange').addEventListener('change', (e) => { S.range = +e.target.value; charts(); });
[['#sOi', 'oi'], ['#sDex', 'dex']].forEach(([id, key]) => $(id).querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { S[key] = b.dataset.m; $(id).querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); if (D) charts(); })));
document.querySelectorAll('.flt input, .flt select').forEach((i) => i.addEventListener('input', () => D && contracts()));
$('#cHead').addEventListener('click', (e) => { const th = e.target.closest('th'); if (!th || !D) return; const k = th.dataset.k; if (S.sk === k) S.sd = -S.sd; else { S.sk = k; S.sd = -1; } contracts(); });
let rz = null; new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => D && charts(), 120); }).observe($('#analysis'));

/* ---------- التحميل ---------- */
(async () => {
  try {
    const get = async (f) => { const r = await fetch(SPAX_DATA + f + '.json?t=' + Date.now(), {cache: 'no-store'}); if (!r.ok) throw new Error(f); return r.json(); };
    const [lv, st, ct, pr] = await Promise.all(['levels', 'strikes', 'contracts', 'gex_profile'].map(get));
    const meta = (lv.meta || []).reduce((o, m) => (o[m.label] = m.value, o), {});
    var tvTxt = {line: '', code: ''};
    D = {levels: lv.rows, strikes: st.rows, contracts: ct.rows, profile: pr.rows, stamp: meta['وقت اللقطة (نيويورك)'] || ''};
    // الانتهاء اللي خلص (بعد 4:15 العصر نيويورك يوم انتهائه) ما نعرضه: نبدأ من العقد الجاي
    try {
      const ny = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date()).reduce((o, p) => (o[p.type] = p.value, o), {});
      const today = `${ny.year}-${ny.month}-${ny.day}`, hm = `${ny.hour}:${ny.minute}`;
      const live = D.levels.filter((r) => r.exp > today || (r.exp === today && hm < '16:15'));
      if (live.length && live.length < D.levels.length) { D.expired = D.levels.filter((r) => !live.includes(r)).map((r) => r.exp); D.levels = live; }
    } catch (e) {}
    S.exp = D.levels[0].exp;
    $('#aExp').innerHTML = D.levels.map((r, i) => `<option value="${esc(r.exp)}">${esc(r.exp)}${i ? '' : ' (الأقرب)'}</option>`).join('');
    $('#aStamp').textContent = 'لقطة Cboe المتأخرة ~15 دقيقة، وقتها ' + D.stamp + ' نيويورك. ' + D.contracts.length + ' عقد ضمن ±5% لأقرب ' + D.levels.length + ' انتهاءات.';
    heroLevels(); unusual(); all(); todayStrip();
    window.SPAX = {D, calcBias, tv: tvTxt}; window.dispatchEvent(new Event('spaxdata'));
    fetch(SPAX_DATA + 'tv.json?t=' + Date.now(), {cache: 'no-store'}).then((r) => r.ok ? r.json() : null).then((d) => { tvTxt.line = d?.tv?.line || ''; $('#tvLine').textContent = tvTxt.line || 'ما فيه سطر في هذي اللقطة.'; $('#tvStamp').textContent = d?.tv ? '(لانتهاء ' + d.tv.exp + '، لقطة ' + (d.time_ny || '') + ' نيويورك)' : ''; }).catch(() => { $('#tvLine').textContent = 'تعذّر التحميل.'; });
    fetch('data/indicator.txt').then((r) => r.ok ? r.text() : '').then((c) => { tvTxt.code = c; $('#tvCode').textContent = c || 'تعذّر التحميل.'; }).catch(() => {});
    const cp = (btn, msg, key) => $(btn).addEventListener('click', async () => { try { await navigator.clipboard.writeText(tvTxt[key]); $(msg).textContent = 'تم النسخ ✓'; } catch (e) { $(msg).textContent = 'النسخ ما اشتغل: حدّد النص من الصندوق وانسخه يدوي.'; } setTimeout(() => { $(msg).textContent = ''; }, 3000); });
    cp('#cpLine', '#cpLineMsg', 'line'); cp('#cpCode', '#cpCodeMsg', 'code');
    fetch('data/desk.txt').then((r) => r.ok ? r.text() : '').then((c) => { tvTxt.desk = c; $('#tvDesk').textContent = c || 'تعذّر التحميل.'; }).catch(() => {});
    cp('#cpDesk', '#cpDeskMsg', 'desk');
    fetch('data/oracle.txt').then((r) => r.ok ? r.text() : '').then((c) => { tvTxt.oracle = c; $('#tvOracle').textContent = c || 'تعذّر التحميل.'; }).catch(() => {});
    cp('#cpOracle', '#cpOracleMsg', 'oracle');
    fetch(SPAX_DATA + 'spx_daily.json?t=' + Date.now(), {cache: 'no-store'}).then((r) => r.ok ? r.json() : null).then((d) => { if (d) { window.spaxSetDaily?.(d); D.today = d.today; bias(); todayStrip(); window.dispatchEvent(new Event('spaxdata')); } }).catch(() => {});
  } catch (e) {
    $('#aStamp').textContent = 'تعذّر تحميل البيانات.';
  }
})();
}
