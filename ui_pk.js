(() => {
'use strict';
const A = ATLAS, P = PK, EMB = window.ATLAS_PK || null;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 1) => x == null ? 'n/d' : Number(x).toFixed(d).replace('.', ','), pct = (x, d = 0) => nf(x * 100, d) + '%', num = s => parseFloat(String(s).replace(',', '.'));
const tip = (l, t) => `<span class="tip" tabindex="0" data-tip="${esc(t)}">${l}</span>`;
const DISCLAIMER = 'Herramienta de análisis estadístico para uso personal. Un pronóstico con alta probabilidad NO garantiza beneficio: las casas cobran un margen y las cuotas de los pronósticos más probables son bajas. Se puede perder dinero. Juega solo con lo que puedas permitirte perder; si sientes que pierdes el control, busca ayuda profesional (en España: jugarbien.es, 900 200 225). Solo para mayores de 18 años. ATLAS AI no apuesta por ti.';
const TIPS = { p: 'Probabilidad que calcula el modelo estadístico de que se cumpla el pronóstico.', rel: 'Fiabilidad histórica: en el backtesting, cuando el modelo dijo una probabilidad parecida, ¿cuántas veces se acertó de verdad? Entre paréntesis, cuántos casos.', pc: 'Probabilidad prudente: la menor entre la del modelo y la acertada en el pasado, restando el margen de error. Es la que se usa para ordenar.', streak: 'Rachas: veces que este mismo pronóstico se cumplió en los últimos 10 partidos de cada equipo.', odds: 'Cuota mínima para que, con esa probabilidad prudente, no pierdas dinero a largo plazo (1 / probabilidad). Si tu casa paga menos, no compensa.' };
const mem = {}, LS = (() => { try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); return localStorage; } catch (e) { return { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; }, removeItem: k => { delete mem[k]; } }; } })();
const jget = (k, d) => { try { return JSON.parse(LS.getItem(k)) ?? d; } catch (e) { return d; } };
const tracker = new P.Tracker(LS);
const DEF = { minP: .70, topPerMatch: 3, horizonH: 48, minGames: 10, fams: { resultado: true, doble: true, btts: true, goles: true, corners: true, tarjetas: true } };
const S = { tab: 'hoy', st: Object.assign({}, DEF, jget('atlas_pk_settings', {})), hist: {}, fixtures: jget('atlas_pk_fixtures', []), bt: jget('atlas_pk_bt', {}), R: EMB ? EMB.R : null, busy: false, err: null, manual: false, f: { div: '', fam: '', minP: '' }, loadedAt: jget('atlas_pk_loadedat', null) };
S.st.fams = Object.assign({}, DEF.fams, S.st.fams);
const toast = (m, ms = 4500) => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), ms); };
const persist = (k, v) => { try { LS.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('El navegador no deja guardar más datos (' + k + '). Quita ligas en Datos.'); return false; } };
const lname = d => A.LEAGUES[d] || d, dayKey = ms => new Date(ms).toLocaleDateString('sv'), hhmm = ms => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const ago = ms => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} días`; };
const dayLabel = k => k === dayKey(Date.now()) ? 'Hoy' : k === dayKey(Date.now() + 864e5) ? 'Mañana' : new Date(k + 'T12:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const bar = (v, c = '') => `<span class="bar ${c}" style="width:${Math.round(v * 70)}px"></span>${pct(v)}`;

/* ---------- historial local (compacto) ---------- */
function saveHist() { const o = {}; for (const [d, ms] of Object.entries(S.hist)) { const T = [...new Set(ms.flatMap(m => [m.h, m.a]))], ix = Object.fromEntries(T.map((x, i) => [x, i])); o[d] = { T, m: ms.map(m => [m.t, ix[m.h], ix[m.a], m.hg, m.ag, m.hc, m.ac, m.hy, m.ay]) }; } return persist('atlas_pk_hist', o); }
function loadHist() { const o = jget('atlas_pk_hist', {}); for (const [d, L] of Object.entries(o)) S.hist[d] = L.m.map(([t, h, a, hg, ag, hc, ac, hy, ay]) => ({ t, d: new Date(t * 864e5).toISOString().slice(0, 10), h: L.T[h], a: L.T[a], hg, ag, hc, ac, hy, ay })); }
function mergeResults(text) {
  let add = 0, divs = new Set(); const parsed = A.loadFootballData(text);
  for (const [div, L] of Object.entries(parsed)) { const cur = S.hist[div] = S.hist[div] || [], have = new Set(cur.map(m => `${m.t}|${m.h}|${m.a}`)); for (const m of L.matches) { const k = `${m.t}|${m.h}|${m.a}`; if (!have.has(k)) { cur.push(m); have.add(k); add++; } } cur.sort((x, y) => x.t - y.t); divs.add(div); }
  return { add, divs: [...divs] };
}
function settleAll() { const res = []; for (const ms of Object.values(S.hist)) for (const m of ms) res.push(m); return tracker.settle(res); }
const seasonWindow = code => { const y = 2000 + +code.slice(0, 2); return [Date.UTC(y, 6, 1) / 864e5, Date.UTC(y + 1, 6, 31) / 864e5]; };
const seasonLoaded = (div, code) => { const [a, b] = seasonWindow(code); return (S.hist[div] || []).filter(m => m.t >= a && m.t <= b).length >= 60; };
const upcoming = () => { const now = Date.now(); return S.fixtures.filter(f => f.kickoff > now && f.kickoff <= now + S.st.horizonH * 36e5); };
const needs = () => { const seasons = P.seasonCodes(Date.now(), 3), out = []; for (const div of [...new Set(upcoming().map(f => f.div))]) { const miss = seasons.filter(s => !seasonLoaded(div, s)); if (miss.length) out.push({ div, miss }); } return out; };

/* ---------- cálculo ---------- */
const setProg = t => { const e = $('#prog'); if (e) e.textContent = t; };
async function compute() {
  if (S.busy) return; S.busy = true; S.err = null; draw();
  try {
    const fx = upcoming(), divs = [...new Set(fx.map(f => f.div))], analyses = [], models = {}, lg = [];
    for (const div of divs) {
      const hist = S.hist[div] || []; if (hist.length < 150) continue;
      let bt = S.bt[div]; if ((!bt || bt.n !== hist.length) && hist.length >= 350) { setProg(`Validando el modelo de ${lname(div)}...`); const r = await P.backtest(hist, { minTrain: 300, stepDays: 45 }, p => setProg(`Validando el modelo de ${lname(div)}... ${Math.round(p * 100)}%`)); S.bt[div] = bt = { n: hist.length, rel: r.rel, matches: r.matches, at: Date.now() }; persist('atlas_pk_bt', S.bt); }
      try { models[div] = P.fitModels(hist); } catch (e) { if (!(e instanceof A.InsufficientData)) throw e; }
    }
    let rel = P.emptyRel(); Object.values(S.bt).forEach(b => { rel = P.mergeRel(rel, b.rel); });
    for (const f of fx) {
      const base = { div: f.div, league: lname(f.div), kickoff: f.kickoff, home: f.home, away: f.away }, hist = S.hist[f.div] || [], m = models[f.div];
      if (!m) { analyses.push(Object.assign(base, { status: 'faltan_datos', reason: `faltan resultados de ${lname(f.div)} (carga sus temporadas en Datos)` })); continue; }
      const known = Object.keys(m.dc.teams); const h = A.matchTeam(f.home, known), a = A.matchTeam(f.away, known);
      if (!h || !a) { analyses.push(Object.assign(base, { status: 'faltan_datos', reason: `equipo sin historial (${!h ? f.home : f.away})` })); continue; }
      try { analyses.push(Object.assign(base, { status: 'ok', analysis: P.analyzeMatch(h, a, f.div, m, hist, rel, { minP: S.st.minP, topPerMatch: S.st.topPerMatch, minGames: S.st.minGames }) })); } catch (e) { analyses.push(Object.assign(base, { status: 'faltan_datos', reason: e.message })); }
    }
    const ok = analyses.filter(x => x.status === 'ok'), top = P.topPicks(ok.map(x => x.analysis), S.st), runDate = new Date().toLocaleDateString('sv');
    for (const p of top) { const fxm = ok.find(x => x.analysis === p.matchRef); tracker.add({ runDate, id: p.id, div: p.div, home: p.home, away: p.away, key: p.key, fam: p.fam, label: p.label, p: p.p, pCons: p.pCons, matchT: Math.floor(fxm.kickoff / 864e5), kickoff: fxm.kickoff }); }
    settleAll();
    S.R = { generatedAt: Date.now(), analyses, rel, leagues: Object.entries(S.bt).map(([d, b]) => ({ div: d, name: lname(d), matches: (S.hist[d] || []).length, bt: b.matches })) };
  } catch (e) { S.err = e.message; console.error(e); }
  S.busy = false; draw();
}

/* ---------- carga de datos ---------- */
async function handleFiles(files) {
  let log = [], newF = 0;
  for (const f of files) {
    try { const text = await f.text();
      if (P.isResultsFile(text)) { const r = mergeResults(text); log.push(`${f.name}: ${r.add} partidos nuevos (${r.divs.join(', ') || 'ninguna liga reconocida'})`); }
      else { const fl = P.parseFixtureList(text), divs = new Set(fl.map(x => x.div)), keep = S.fixtures.filter(x => !divs.has(x.div)); S.fixtures = keep.concat(fl); newF += fl.length; log.push(`${f.name}: calendario con ${fl.length} partidos`); }
    } catch (e) { log.push(`${f.name}: no se pudo leer (${e.message})`); }
  }
  saveHist(); persist('atlas_pk_fixtures', S.fixtures); S.loadedAt = Date.now(); persist('atlas_pk_loadedat', S.loadedAt); toast(log.join(' · '), 7000); S.err = null; await compute();
}
async function autoLoad() {
  if (S.busy) return; S.busy = true; S.err = null; S.manual = false; draw();
  const get = async url => { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); };
  try {
    setProg('Descargando calendario...'); const fl = P.parseFixtureList(await get('https://www.football-data.co.uk/fixtures.csv')); S.fixtures = fl; persist('atlas_pk_fixtures', fl);
    const todo = needs(); let i = 0, tot = todo.reduce((s, n) => s + n.miss.length, 0);
    for (const n of todo) for (const s of n.miss) { setProg(`Descargando ${lname(n.div)} ${s} (${++i}/${tot})...`); try { mergeResults(await get(P.seasonUrl(s, n.div))); } catch (e) { /* temporada sin fichero: se sigue */ } }
    saveHist(); S.loadedAt = Date.now(); persist('atlas_pk_loadedat', S.loadedAt);
  } catch (e) { S.manual = true; S.busy = false; draw(); return toast('El navegador no deja descargar los datos solo. Usa los enlaces de abajo y arrastra los archivos (se hace una vez).', 7000); }
  S.busy = false; await compute();
}

/* ---------- vistas ---------- */
const TABS = [['hoy', 'Hoy'], ['partidos', 'Todos los partidos'], ['datos', 'Datos'], ['fiabilidad', 'Fiabilidad'], ['seguimiento', 'Mis pronósticos'], ['ajustes', 'Ajustes'], ['ayuda', 'Ayuda']];
function chrome() {
  $('#nav').innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${l}</button>`).join('');
  const nM = Object.values(S.hist).reduce((s, x) => s + x.length, 0), g = S.R ? S.R.generatedAt : null;
  $('#chips').innerHTML = `<span class="chip ${nM || EMB ? 'ok' : 'bad'}">Datos: <b>${EMB ? 'automáticos' : nM ? nM + ' partidos' : 'sin cargar'}</b></span><span class="chip ${g && Date.now() - g < 36e5 * 30 ? 'ok' : 'bad'}">Análisis: <b>${g ? 'hace ' + ago(g) : 'pendiente'}</b></span>`;
}
const tick = () => { $('#clock').textContent = new Date().toLocaleString('es-ES', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };
function draw() { chrome(); ({ hoy: vHoy, partidos: vPartidos, datos: vDatos, fiabilidad: vFiab, seguimiento: vSeg, ajustes: vAjustes, ayuda: vAyuda })[S.tab](); }
function show(t) { S.tab = t; draw(); window.scrollTo(0, 0); }
const errBox = () => S.err ? `<div class="note bad"><b>Ha ocurrido un error.</b> ${esc(S.err)}</div>` : '';
const progBox = () => S.busy ? `<div class="note"><b>Trabajando...</b> <span id="prog"></span><div class="progress" style="margin-top:8px"><div style="width:100%;animation:none"></div></div></div>` : '';

function pickRow(p, fx, label) {
  const lk = p.relRate != null ? `${pct(p.relRate)} <span class="muted">(${p.relN})</span>` : '<span class="muted">sin datos</span>';
  return `<tr class="click" data-why="${esc(p.id)}"><td><b>${label}</b></td><td>${esc(fx.home)} - ${esc(fx.away)}</td><td class="muted">${esc(fx.league)}</td><td><b>${esc(p.label)}</b></td><td>${pct(p.p)}</td><td>${lk}</td><td><b>${pct(p.pCons)}</b></td><td class="muted">${p.streakH.k}/${p.streakH.n} · ${p.streakA.k}/${p.streakA.n}</td><td>${nf(p.minOdds, 2)}</td><td><span class="info">Ver por qué</span></td></tr>`;
}
const pickHead = `<tr><th>Hora</th><th>Partido</th><th>Liga</th><th>Pronóstico</th><th>${tip('Prob. modelo', TIPS.p)}</th><th>${tip('Fiabilidad histórica', TIPS.rel)}</th><th>${tip('Prob. prudente', TIPS.pc)}</th><th>${tip('Rachas', TIPS.streak)}</th><th>${tip('Cuota mín.', TIPS.odds)}</th><th></th></tr>`;
function topList() {
  if (!S.R) return []; const f = S.f, ok = S.R.analyses.filter(x => x.status === 'ok');
  return P.topPicks(ok.map(x => x.analysis), S.st).filter(p => S.st.fams[p.fam] && (!f.div || p.div === f.div) && (!f.fam || p.fam === f.fam) && (f.minP === '' || p.pCons >= num(f.minP) / 100)).map(p => ({ p, fx: ok.find(x => x.analysis === p.matchRef) }));
}
function onboarding() {
  return `<div class="card"><h3>Para empezar (una sola vez)</h3><p style="margin:0 0 10px">ATLAS AI necesita dos cosas, gratis y sin claves: el <b>calendario</b> de partidos y los <b>resultados históricos</b> de cada liga (con córners y tarjetas) de football-data.co.uk.</p><div class="row"><button class="btn" id="b_auto">Cargar todo automáticamente</button><span class="muted">Si el navegador no lo permite, te guío paso a paso en la pestaña <a href="#" data-tab="datos">Datos</a>.</span></div></div>`;
}
function vHoy() {
  const f = S.f; let h = `<h1>Pronósticos con más probabilidad de acierto</h1><p class="sub">${esc(new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))} · el modelo estudia cada partido (goles, córners, tarjetas...) y propone lo que más probablemente se cumplirá. Pulsa uno para ver por qué.</p>`;
  h += errBox() + progBox();
  if (!S.R && !S.busy) { h += Object.keys(S.hist).length || S.fixtures.length ? `<div class="card"><div class="row" style="margin:0"><div style="flex:1">Hay datos cargados pero aún no se ha analizado.</div><button class="btn" id="b_comp">Analizar ahora</button></div></div>` : onboarding(); }
  else if (S.R) {
    const ok = S.R.analyses.filter(x => x.status === 'ok'), list = topList(), today = dayKey(Date.now()), tl = list.filter(x => dayKey(x.fx.kickoff) === today), later = list.filter(x => dayKey(x.fx.kickoff) !== today), fal = S.R.analyses.filter(x => x.status !== 'ok');
    const lgs = [...new Set(ok.map(x => x.div))], avg = list.length ? list.reduce((s, x) => s + x.p.pCons, 0) / list.length : null;
    h += `<div class="grid g5"><div class="card kpi"><span>Partidos analizados</span><b>${ok.length}</b></div><div class="card kpi"><span>Ligas</span><b>${lgs.length}</b></div><div class="card kpi"><span>Pronósticos recomendados</span><b class="${list.length ? 'pos' : ''}">${list.length}</b></div><div class="card kpi"><span>${tip('Prob. prudente media', TIPS.pc)}</span><b>${avg != null ? pct(avg) : 'n/d'}</b></div><div class="card kpi"><span>Hoy</span><b>${tl.length}</b></div></div>`;
    h += `<div class="row"><div><label>Liga</label><select id="f_div"><option value="">Todas</option>${lgs.map(d => `<option value="${d}" ${f.div === d ? 'selected' : ''}>${esc(lname(d))}</option>`).join('')}</select></div><div><label>Tipo</label><select id="f_fam"><option value="">Todos</option>${P.FAMS.map(x => `<option value="${x}" ${f.fam === x ? 'selected' : ''}>${esc(P.FAM_NAME[x])}</option>`).join('')}</select></div><div><label>Prob. prudente mín. %</label><input id="f_minp" style="width:90px" value="${esc(f.minP)}" placeholder="${pct(S.st.minP)}"></div></div>`;
    h += `<h2>Hoy</h2>` + (tl.length ? `<div class="wrap"><table>${pickHead}${tl.map(x => pickRow(x.p, x.fx, hhmm(x.fx.kickoff))).join('')}</table></div>` : `<div class="note ${ok.length ? 'good' : 'warn'}">${ok.length ? '<b>Hoy ningún pronóstico alcanza la probabilidad mínima.</b> Es un resultado válido: no se recomienda por obligación. Baja el umbral en Ajustes si quieres ver más.' : '<b>No hay partidos analizados para hoy.</b> Mira la pestaña Datos: puede faltar el calendario o algún historial.'}</div>`);
    if (later.length) h += `<h2>Próximos partidos</h2><div class="wrap"><table>${pickHead}${later.slice(0, 150).map(x => pickRow(x.p, x.fx, `${dayLabel(dayKey(x.fx.kickoff))} ${hhmm(x.fx.kickoff)}`)).join('')}</table></div>`;
    if (fal.length) h += `<div class="note warn"><b>${fal.length} partidos sin analizar:</b> ${fal.slice(0, 6).map(x => esc(x.home + ' - ' + x.away + ' (' + x.reason + ')')).join('; ')}${fal.length > 6 ? '...' : ''}. <a href="#" data-tab="datos">Ver Datos</a>.</div>`;
  }
  h += `<div class="note warn" style="margin-top:22px">${esc(DISCLAIMER)}</div>`; $('#main').innerHTML = h;
  $('#b_auto')?.addEventListener('click', autoLoad); $('#b_comp')?.addEventListener('click', compute);
  const bind = (id, k, ev = 'input') => { const e = $('#' + id); if (!e) return; e.addEventListener(ev, () => { f[k] = e.value; vHoy(); const n = $('#' + id); if (n.type === 'text') { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); };
  bind('f_div', 'div', 'change'); bind('f_fam', 'fam', 'change'); bind('f_minp', 'minP');
}

/* ---------- por qué ---------- */
function whyHTML(p, fx) {
  const m = fx.analysis, ph = m.profileH, pa = m.profileA, row = (n, a, b) => `<tr><td>${n}</td><td>${a}</td><td>${b}</td></tr>`;
  let h = `<h1>${esc(fx.home)} - ${esc(fx.away)}</h1><p class="sub">${esc(fx.league)} · ${new Date(fx.kickoff).toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short' })}</p>`;
  h += `<div class="card" style="border-left:3px solid var(--pos)"><h3>${esc(p.label)} · probabilidad prudente ${pct(p.pCons)}</h3>${P.explain(p, m).map(l => `<p style="margin:0 0 8px">${esc(l)}</p>`).join('')}</div>`;
  h += `<div class="grid g5" style="margin-top:12px"><div class="card kpi"><span>${tip('Prob. modelo', TIPS.p)}</span><b>${pct(p.p)}</b></div><div class="card kpi"><span>${tip('Fiabilidad histórica', TIPS.rel)}</span><b>${p.relRate != null ? pct(p.relRate) : 'n/d'}</b><span class="muted">${p.relN} casos</span></div><div class="card kpi"><span>${tip('Prob. prudente', TIPS.pc)}</span><b class="pos">${pct(p.pCons)}</b></div><div class="card kpi"><span>${tip('Cuota mínima', TIPS.odds)}</span><b>${nf(p.minOdds, 2)}</b></div><div class="card kpi"><span>${tip('Rachas', TIPS.streak)}</span><b>${p.streakH.k}/${p.streakH.n} · ${p.streakA.k}/${p.streakA.n}</b></div></div>`;
  h += `<h2>Cómo vienen los dos equipos (últimos 10 partidos)</h2><div class="wrap"><table><tr><th></th><th>${esc(fx.home)}</th><th>${esc(fx.away)}</th></tr>${row('Goles totales por partido', nf(ph.goals), nf(pa.goals))}${row('Goles a favor / en contra', `${nf(ph.scored)} / ${nf(ph.conceded)}`, `${nf(pa.scored)} / ${nf(pa.conceded)}`)}${row('Córners totales por partido', nf(ph.corners), nf(pa.corners))}${row('Córners a favor', nf(ph.cornersFor), nf(pa.cornersFor))}${row('Tarjetas amarillas totales', nf(ph.cards), nf(pa.cards))}${row('Ambos marcan (% de partidos)', ph.btts != null ? pct(ph.btts) : 'n/d', pa.btts != null ? pct(pa.btts) : 'n/d')}</table></div>`;
  const dist = p.fam === 'corners' ? m.dist.corners : p.fam === 'tarjetas' ? m.dist.cards : null;
  if (dist) { const mx = Math.max(...dist); h += `<h2>Reparto de probabilidad del total de ${p.fam === 'corners' ? 'córners' : 'tarjetas'}</h2><div class="card">${dist.map((v, k) => v < 0.004 && k > 3 ? '' : `<div style="display:flex;align-items:center;gap:8px;margin:2px 0"><span style="width:28px;text-align:right" class="muted">${k}</span><span class="bar ${(p.key.includes('over') ? k > parseFloat(p.key.split('_')[2]) : k < parseFloat(p.key.split('_')[2])) ? 'p' : ''}" style="width:${Math.round(v / mx * 260)}px"></span><span class="muted">${pct(v, 1)}</span></div>`).join('')}<p class="muted" style="margin:8px 0 0">Las barras verdes son los totales con los que se cumple el pronóstico.</p></div>`; }
  h += `<h2>Otros pronósticos de este partido</h2><div class="wrap"><table><tr><th>Pronóstico</th><th>Prob. modelo</th><th>Fiabilidad hist.</th><th>Prob. prudente</th><th>Estado</th></tr>${m.picks.map(x => `<tr${x.id === p.id ? ' style="background:var(--s2)"' : ''}><td>${esc(x.label)}</td><td>${pct(x.p)}</td><td>${x.relRate != null ? pct(x.relRate) + ' <span class="muted">(' + x.relN + ')</span>' : 'n/d'}</td><td>${x.pCons != null ? pct(x.pCons) : 'n/d'}</td><td>${x.recommended ? '<span class="pos">recomendado</span>' : '<span class="muted">' + esc(x.why.join('; ')) + '</span>'}</td></tr>`).join('')}</table></div>`;
  h += `<h2>Antes de apostar</h2><div class="card"><ul class="l"><li>Mira alineaciones, lesiones, sanciones y árbitro: el modelo no los conoce.</li><li>Compara con la cuota real de tu casa: si es menor que ${nf(p.minOdds, 2)}, a largo plazo no compensa aunque se acierte mucho.</li><li>Una probabilidad del ${pct(p.pCons)} significa que se falla alrededor de ${Math.round((1 - p.pCons) * 100)} de cada 100 veces. Los fallos llegan, y a veces seguidos.</li></ul></div>`;
  return h;
}
function openModal(html) { const m = $('#modal'); m.innerHTML = `<div><div style="text-align:right"><button class="btn sec sm" data-close>Cerrar</button></div>${html}<div class="note warn">${esc(DISCLAIMER)}</div></div>`; m.style.display = 'block'; m.scrollTop = 0; }

/* ---------- todos los partidos ---------- */
function vPartidos() {
  let h = `<h1>Todos los partidos analizados</h1><p class="sub">Para cada partido, sus mejores pronósticos según el modelo.</p>`;
  if (!S.R || !S.R.analyses.length) return $('#main').innerHTML = h + `<div class="note">Todavía no hay partidos analizados. Ve a <a href="#" data-tab="hoy">Hoy</a>.</div>`;
  const days = [...new Set(S.R.analyses.map(x => dayKey(x.kickoff)))].sort();
  for (const d of days) h += `<h2>${esc(dayLabel(d))}</h2><div class="wrap"><table><tr><th>Hora</th><th>Partido</th><th>Liga</th><th>Goles esp.</th><th>Córners esp.</th><th>Tarjetas esp.</th><th>Mejores pronósticos</th></tr>` + S.R.analyses.filter(x => dayKey(x.kickoff) === d).sort((a, b) => a.kickoff - b.kickoff).map(x => {
    if (x.status !== 'ok') return `<tr><td>${hhmm(x.kickoff)}</td><td>${esc(x.home)} - ${esc(x.away)}</td><td class="muted">${esc(x.league)}</td><td colspan="4" class="neg">Sin analizar: ${esc(x.reason)}</td></tr>`;
    const m = x.analysis, top = m.picks.filter(p => p.recommended && S.st.fams[p.fam]).slice(0, 3);
    return `<tr class="${top.length ? 'click' : ''}" ${top.length ? `data-why="${esc(top[0].id)}"` : ''}><td>${hhmm(x.kickoff)}</td><td>${esc(x.home)} - ${esc(x.away)}</td><td class="muted">${esc(x.league)}</td><td>${nf(m.exp.goals[0] + m.exp.goals[1])}</td><td>${m.exp.corners ? nf(m.exp.corners[0] + m.exp.corners[1]) : 'n/d'}</td><td>${m.exp.cards ? nf(m.exp.cards[0] + m.exp.cards[1]) : 'n/d'}</td><td>${top.length ? top.map(p => `${esc(p.label)} <span class="muted">${pct(p.pCons)}</span>`).join('<br>') : '<span class="muted">ninguno supera el umbral</span>'}</td></tr>`; }).join('') + '</table></div>';
  $('#main').innerHTML = h;
}

/* ---------- datos ---------- */
function vDatos() {
  let h = `<h1>Datos</h1><p class="sub">${EMB ? 'Esta versión se actualiza sola cada día en internet: aquí ves de dónde salen los datos.' : 'Todo se guarda en este navegador. Fuente gratuita y sin claves: football-data.co.uk.'}</p>${errBox()}${progBox()}`;
  if (EMB) { h += `<div class="card"><ul class="l"><li>Calendario y resultados: football-data.co.uk (gratuito).</li><li>Última actualización: ${new Date(EMB.R.generatedAt).toLocaleString('es-ES')}.</li><li>Ligas con datos: ${EMB.R.leagues.map(l => esc(l.name) + ' (' + l.matches + ')').join(', ') || 'ninguna'}.</li></ul></div>`; return $('#main').innerHTML = h; }
  h += `<div class="card"><div class="row" style="margin:0"><div style="flex:1"><h3 style="margin:0 0 4px">1. Carga automática</h3><span class="muted">Descarga el calendario y los historiales que haga falta. ${S.loadedAt ? 'Última carga hace ' + ago(S.loadedAt) + '.' : ''}</span></div><button class="btn" id="b_auto" ${S.busy ? 'disabled' : ''}>Cargar automáticamente</button></div></div>`;
  const nd = needs(), up = upcoming();
  h += `<div class="card" style="margin-top:12px"><h3>2. O arrastra los archivos tú</h3><p class="muted" style="margin:0 0 10px">Si la carga automática no funciona (el navegador puede bloquearla), baja los archivos con los enlaces de abajo y selecciónalos todos a la vez aquí. Si un enlace se abre como texto, guárdalo con Ctrl+S.</p><input type="file" id="files" accept=".csv,text/csv" multiple></div>`;
  h += `<div class="card" style="margin-top:12px"><h3>Qué archivos hacen falta</h3><p style="margin:0 0 8px"><b>Calendario:</b> <a target="_blank" rel="noopener" href="https://www.football-data.co.uk/fixtures.csv">fixtures.csv</a> ${S.fixtures.length ? `<span class="pos">cargado (${up.length} partidos próximos en ${new Set(up.map(f => f.div)).size} ligas)</span>` : '<span class="neg">falta</span>'}</p>`;
  if (!S.fixtures.length) h += '<p class="muted" style="margin:0">Cuando cargues el calendario, aquí aparecerá la lista exacta de historiales que necesitas.</p>';
  else if (!up.length) h += `<div class="note warn">El calendario no tiene partidos en las próximas ${S.st.horizonH} horas. Solo trae la semana en curso y se actualiza dos veces por semana.</div>`;
  else { const seasons = P.seasonCodes(Date.now(), 3); h += `<div class="wrap"><table><tr><th>Liga</th><th>Partidos cargados</th>${seasons.map(s => `<th>Temporada ${s.slice(0, 2)}/${s.slice(2)}</th>`).join('')}</tr>` + [...new Set(up.map(f => f.div))].map(d => `<tr><td>${esc(lname(d))}</td><td>${(S.hist[d] || []).length}</td>${seasons.map(s => seasonLoaded(d, s) ? '<td class="pos">cargada</td>' : `<td><a target="_blank" rel="noopener" href="${P.seasonUrl(s, d)}">descargar</a></td>`).join('')}</tr>`).join('') + '</table></div>'; if (!nd.length) h += '<p class="pos" style="margin:8px 0 0">Tienes todo lo necesario.</p>'; }
  h += `</div>`;
  const ds = Object.keys(S.hist); if (ds.length) h += `<h2>Historial guardado</h2><div class="wrap"><table><tr><th>Liga</th><th>Partidos</th><th>Con córners</th><th>Con tarjetas</th><th>Último partido</th><th>Validación del modelo</th><th></th></tr>${ds.map(d => { const ms = S.hist[d], b = S.bt[d]; return `<tr><td>${esc(lname(d))}</td><td>${ms.length}</td><td>${ms.filter(m => m.hc != null).length}</td><td>${ms.filter(m => m.hy != null).length}</td><td>${ms.length ? ms[ms.length - 1].d : ''}</td><td>${b ? b.matches + ' partidos validados' : '<span class="muted">pendiente</span>'}</td><td><button class="btn sec sm" data-deldiv="${d}">Quitar</button></td></tr>`; }).join('')}</table></div>`;
  $('#main').innerHTML = h;
  $('#b_auto')?.addEventListener('click', autoLoad); $('#files')?.addEventListener('change', e => handleFiles([...e.target.files]));
}

/* ---------- fiabilidad ---------- */
function vFiab() {
  let h = `<h1>Fiabilidad del modelo</h1><p class="sub">La prueba de fuego de un pronosticador: cuando dice «80 %», ¿acierta el 80 %? Se mide con partidos pasados, prediciendo cada bloque de fechas solo con lo anterior (sin ver el futuro).</p>`;
  const rel = S.R && S.R.rel; if (!rel) return $('#main').innerHTML = h + `<div class="note warn">Aún no hay validación. Se calcula al cargar los datos de una liga (necesita unos 350 partidos, es decir, unas 1-2 temporadas).</div>`;
  h += `<div class="wrap"><table><tr><th>Tipo de pronóstico</th><th>Cuando el modelo dijo...</th><th>Casos</th><th>Se acertó</th><th>Diferencia</th></tr>`;
  for (const f of P.FAMS) for (let i = 8; i < 20; i++) { const n = rel[f].n[i]; if (n < 30) continue; const pm = rel[f].ps[i] / n, ob = rel[f].h[i] / n, d = ob - pm; h += `<tr><td>${esc(P.FAM_NAME[f])}</td><td>${pct(pm)}</td><td>${n}</td><td><b>${pct(ob)}</b></td><td class="${Math.abs(d) < .04 ? 'pos' : 'warnc'}">${d >= 0 ? '+' : ''}${nf(d * 100)} pts</td></tr>`; }
  h += `</table></div><div class="note">Una diferencia cerca de 0 significa que las probabilidades del modelo son honestas. Si el modelo se pasa de optimista en un tramo, la app ya lo tiene en cuenta: usa la probabilidad prudente (la menor entre la del modelo y la acertada en el pasado).</div><div class="note warn">Importante: acertar mucho no es lo mismo que ganar dinero. Con un 85 % de acierto, la cuota justa es 1,18: si tu casa paga menos, pierdes a largo plazo.</div>`;
  $('#main').innerHTML = h;
}

/* ---------- seguimiento ---------- */
function vSeg() {
  const pf = tracker.performance(), outs = tracker.outcomes(), preds = tracker.preds(); let h = `<h1>Mis pronósticos</h1><p class="sub">Cada pronóstico recomendado se guarda solo y se liquida solo cuando cargas los resultados. Los fallos nunca se borran.</p>`;
  const src = EMB ? EMB.R.perf : pf, rows = EMB ? EMB.R.preds : preds.slice().reverse().slice(0, 300).map(p => Object.assign({}, p, { outcome: outs[p.id] || null }));
  h += `<div class="grid g5"><div class="card kpi"><span>Guardados</span><b>${src.saved}</b></div><div class="card kpi"><span>Liquidados</span><b>${src.settled}</b></div>` + (src.settled ? `<div class="card kpi"><span>Aciertos</span><b>${src.hits} de ${src.settled}</b></div><div class="card kpi"><span>Acierto real</span><b class="${src.hitRate >= src.expected - .03 ? 'pos' : 'warnc'}">${pct(src.hitRate)}</b></div><div class="card kpi"><span>${tip('Acierto esperado', 'Media de las probabilidades prudentes con las que se recomendaron.')}</span><b>${pct(src.expected)}</b></div></div>` : `</div><div class="note">Todavía no hay pronósticos liquidados. Aparecerán cuando se jueguen los partidos y cargues los resultados.</div>`);
  if (src.settled) h += `<div class="wrap" style="margin-top:12px"><table><tr><th>Tipo</th><th>Liquidados</th><th>Aciertos</th><th>Acierto real</th><th>Esperado</th></tr>${Object.entries(src.byFam).map(([f, b]) => `<tr><td>${esc(P.FAM_NAME[f])}</td><td>${b.n}</td><td>${b.hits}</td><td>${pct(b.hits / b.n)}</td><td class="muted">${pct(b.ps / b.n)}</td></tr>`).join('')}</table></div><p class="muted">Con pocos pronósticos estas cifras son muy ruidosas: hacen falta cientos para juzgar.</p>`;
  h += `<h2>Historial</h2><div class="wrap"><table><tr><th>Fecha</th><th>Partido</th><th>Pronóstico</th><th>Prob. prudente</th><th>Resultado</th></tr>${rows.map(p => { const o = p.outcome; return `<tr><td class="muted">${esc(p.runDate)}</td><td>${esc(p.home)} - ${esc(p.away)}</td><td>${esc(p.label)}</td><td>${pct(p.pCons ?? p.p)}</td><td>${o ? (o.hit ? '<span class="pos">acierto</span>' : '<span class="neg">fallo</span>') + ` <span class="muted">${o.hg}-${o.ag}${o.hc != null ? ' · ' + (o.hc + o.ac) + ' córners' : ''}${o.hy != null ? ' · ' + (o.hy + o.ay) + ' amarillas' : ''}</span>` : '<span class="muted">pendiente</span>'}</td></tr>`; }).join('')}</table></div>`;
  if (!EMB) h += `<div class="row"><button class="btn sec" id="b_exp">Exportar copia (JSON)</button><label class="btn sec" style="margin:0;display:inline-block">Importar<input type="file" id="b_imp" accept=".json" style="display:none"></label><span class="muted">El historial vive en este navegador: exporta copias de vez en cuando.</span></div>`;
  $('#main').innerHTML = h + `<div class="note warn" style="margin-top:20px">${esc(DISCLAIMER)}</div>`;
  $('#b_exp')?.addEventListener('click', () => { const b = new Blob([JSON.stringify({ preds: tracker.preds(), outcomes: tracker.outcomes() }, null, 1)], { type: 'application/json' }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'atlas-pronosticos-' + new Date().toLocaleDateString('sv') + '.json'; a.click(); });
  $('#b_imp')?.addEventListener('change', async e => { try { const d = JSON.parse(await e.target.files[0].text()), cur = tracker.preds(); let n = 0; for (const p of d.preds || []) if (!cur.some(x => x.id === p.id)) { cur.push(p); n++; } LS.setItem('atlas_pk_preds', JSON.stringify(cur)); const o = tracker.outcomes(); Object.entries(d.outcomes || {}).forEach(([k, v]) => { if (!o[k]) o[k] = v; }); LS.setItem('atlas_pk_outcomes', JSON.stringify(o)); toast(n + ' importados.'); vSeg(); } catch (x) { toast('Archivo no válido.'); } });
}

/* ---------- ajustes y ayuda ---------- */
function vAjustes() {
  const st = S.st; let h = `<h1>Ajustes</h1><p class="sub">Los cambios se aplican al guardar y se vuelve a analizar al instante.</p>`;
  if (EMB) h += `<div class="note">En esta versión automática los filtros de cálculo se fijan al generar la página; aquí solo puedes elegir qué tipos de pronóstico mostrar.</div>`;
  h += `<div class="card"><div class="row"><div><label>${tip('Probabilidad prudente mínima %', TIPS.pc)}</label><input id="a_minp" style="width:100px" value="${nf(st.minP * 100, 0)}" ${EMB ? 'disabled' : ''}></div><div><label>Pronósticos máx. por partido</label><input id="a_top" style="width:100px" value="${st.topPerMatch}" ${EMB ? 'disabled' : ''}></div><div><label>Partidos mín. de historial</label><input id="a_mg" style="width:100px" value="${st.minGames}" ${EMB ? 'disabled' : ''}></div><div><label>Horizonte</label><select id="a_hor" ${EMB ? 'disabled' : ''}><option value="24" ${st.horizonH === 24 ? 'selected' : ''}>24 horas</option><option value="48" ${st.horizonH === 48 ? 'selected' : ''}>48 horas</option><option value="96" ${st.horizonH === 96 ? 'selected' : ''}>4 días</option></select></div></div>
  <label>Tipos de pronóstico a mostrar</label><div style="columns:2 220px">${P.FAMS.map(f => `<label style="color:var(--tx);font-size:14px;display:flex;gap:6px"><input type="checkbox" class="a_fam" value="${f}" ${st.fams[f] ? 'checked' : ''}> ${esc(P.FAM_NAME[f])}</label>`).join('')}</div></div>
  <div class="row"><button class="btn" id="a_save">Guardar</button><button class="btn sec" id="a_def">Restaurar por defecto</button></div><p class="muted">Subir la probabilidad mínima da menos pronósticos pero más seguros (y con cuotas más bajas).</p>`;
  $('#main').innerHTML = h;
  $('#a_save').addEventListener('click', () => { const g = id => $('#' + id) ? num($('#' + id).value) : NaN, fams = Object.fromEntries($$('.a_fam').map(x => [x.value, x.checked]));
    if (!EMB) { const minP = g('a_minp') / 100, top = g('a_top'), mg = g('a_mg'); if (!(minP > 0.3 && minP < 1) || !(top >= 1) || !(mg >= 0)) return toast('Revisa los valores: la probabilidad debe estar entre 30 y 99.'); Object.assign(st, { minP, topPerMatch: Math.round(top), minGames: Math.round(mg), horizonH: +$('#a_hor').value }); }
    st.fams = fams; persist('atlas_pk_settings', st); toast('Ajustes guardados.'); if (!EMB && (S.fixtures.length)) compute(); else draw(); });
  $('#a_def').addEventListener('click', () => { S.st = Object.assign({}, DEF, { fams: Object.assign({}, DEF.fams) }); persist('atlas_pk_settings', S.st); toast('Restaurado.'); vAjustes(); });
}
function vAyuda() {
  $('#main').innerHTML = `<h1>Ayuda y glosario</h1><p class="sub">Qué hace esta aplicación y cómo leerla.</p>
<div class="card"><h3>Cómo funciona</h3><ol class="l"><li><b>Estudia cada partido:</b> con los resultados y estadísticas pasadas de los dos equipos (goles, córners, tarjetas), da más peso a lo reciente y distingue casa y fuera.</li><li><b>Calcula probabilidades</b> de muchos pronósticos: ganador, doble oportunidad, goles, ambos marcan, córners y tarjetas.</li><li><b>Las contrasta con el pasado:</b> «cuando dije 80 %, ¿cuántas veces acerté?». Si el modelo es demasiado optimista, usa la cifra más baja.</li><li><b>Recomienda</b> solo los que superan tu umbral de probabilidad prudente (70 % por defecto), ordenados de más a menos probable.</li><li><b>Tú decides:</b> «Ver por qué» te enseña los números. Nada se apuesta desde aquí.</li></ol></div>
<h2>Glosario</h2><dl><dt>Probabilidad del modelo</dt><dd>${TIPS.p}</dd><dt>Fiabilidad histórica</dt><dd>${TIPS.rel}</dd><dt>Probabilidad prudente</dt><dd>${TIPS.pc}</dd><dt>Rachas</dt><dd>${TIPS.streak}</dd><dt>Cuota mínima</dt><dd>${TIPS.odds}</dd></dl>
<h2>Límites (léelos)</h2><div class="card"><ul class="l"><li><b>Acertar mucho no es ganar dinero.</b> Los pronósticos más probables tienen cuotas bajas y la casa cobra un margen. La app te da la cuota mínima para que compense; si tu casa paga menos, no te interesa.</li><li><b>Nada es seguro:</b> un 85 % falla 15 de cada 100 veces, a veces seguidas.</li><li><b>El modelo no conoce</b> alineaciones, lesiones, sanciones, árbitro, clima ni motivación.</li><li><b>Córners y tarjetas</b> solo hay datos en las ligas principales de football-data.co.uk (sobre todo Europa); en otras ligas solo se analizan goles y resultados, si hay datos.</li><li><b>Datos gratuitos:</b> el calendario se actualiza solo dos veces por semana y los resultados con algo de retraso.</li></ul></div><div class="note warn">${esc(DISCLAIMER)}</div>`;
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]'); if (t) { e.preventDefault(); return show(t.dataset.tab); }
  const w = e.target.closest('[data-why]'); if (w && S.R) { const id = w.dataset.why; for (const fx of S.R.analyses) if (fx.status === 'ok') { const p = fx.analysis.picks.find(x => x.id === id); if (p) { try { openModal(whyHTML(p, fx)); } catch (x) { console.error(x); toast('No se pudo abrir el detalle.'); } return; } } return; }
  const dd = e.target.closest('[data-deldiv]'); if (dd) { delete S.hist[dd.dataset.deldiv]; delete S.bt[dd.dataset.deldiv]; saveHist(); persist('atlas_pk_bt', S.bt); S.R = null; draw(); return; }
  if (e.target.closest('[data-close]') || e.target.id === 'modal') $('#modal').style.display = 'none';
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#modal').style.display = 'none'; });
tick(); setInterval(tick, 30000);
if (!EMB) loadHist(); draw(); if (!EMB && S.fixtures.length && Object.keys(S.hist).length) compute();
})();
