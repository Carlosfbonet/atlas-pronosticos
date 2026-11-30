/* ATLAS AI · Pronósticos. Estudia cada partido (goles, córners, tarjetas) y propone los pronósticos con MÁS PROBABILIDAD de acierto.
   Cada probabilidad se contrasta con un backtesting: "cuando el modelo dijo ~80%, ¿cuántas veces acertó de verdad?".
   Funciones puras (sin red): se prueban con datos simulados. */
const PK = (() => {
'use strict';
const A = ATLAS, sum = a => a.reduce((x, y) => x + y, 0), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), lc = x => String(x).replace('.', ',');

/* ---------- matemática ---------- */
const LGC = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
function lgamma(x) { let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (let j = 0; j < 6; j++) s += LGC[j] / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
/* distribución del total (córners, tarjetas): Poisson si no hay sobredispersión, binomial negativa si la hay */
function totalDist(mean, phi, K = 45) {
  const out = new Float64Array(K + 1);
  if (phi < 1.03) for (let k = 0; k <= K; k++) out[k] = Math.exp(-mean + k * Math.log(mean) - lgamma(k + 1));
  else { const r = mean / (phi - 1), p = r / (r + mean); for (let k = 0; k <= K; k++) out[k] = Math.exp(lgamma(k + r) - lgamma(k + 1) - lgamma(r) + r * Math.log(p) + k * Math.log(1 - p)); }
  const t = sum(Array.from(out)); for (let k = 0; k <= K; k++) out[k] /= t; return out;
}
const pOver = (dist, line) => { let s = 0; for (let k = 0; k < dist.length; k++) if (k > line) s += dist[k]; return s; };

/* ---------- modelo de tasas por equipo (Poisson con ataque/defensa/localía y peso temporal) ---------- */
class RateModel {
  constructor(o = {}) { this.xi = o.xi ?? 0.0019; this.reg = o.reg ?? 1; this.minMatches = o.minMatches ?? 80; this.fitted = false; }
  fit(matches, getX, getY, asOfT = null) {
    const use = matches.filter(m => (asOfT == null || m.t < asOfT) && getX(m) != null && getY(m) != null);
    if (use.length < this.minMatches) throw new A.InsufficientData(`Se necesitan al menos ${this.minMatches} partidos con esa estadística; hay ${use.length}`);
    let mx = -Infinity; for (const m of use) if (m.t > mx) mx = m.t; const ref = asOfT ?? (mx + 1);
    const teams = [...new Set(use.flatMap(m => [m.h, m.a]))].sort(), idx = {}; teams.forEach((t, i) => idx[t] = i); const n = teams.length, N = use.length;
    const H = Int32Array.from(use, m => idx[m.h]), Aw = Int32Array.from(use, m => idx[m.a]), X = Float64Array.from(use, getX), Y = Float64Array.from(use, getY);
    const W = Float64Array.from(use, m => Math.exp(-this.xi * (ref - m.t))), CONST = Float64Array.from(use, (m, k) => lgamma(X[k] + 1) + lgamma(Y[k] + 1)), reg = this.reg;
    const fg = th => {
      let ma = 0, md = 0; for (let i = 0; i < n; i++) { ma += th[i]; md += th[n + i]; } ma /= n; md /= n;
      const att = new Float64Array(n), dfn = new Float64Array(n); for (let i = 0; i < n; i++) { att[i] = th[i] - ma; dfn[i] = th[n + i] - md; }
      const c = th[2 * n], ha = th[2 * n + 1], ga = new Float64Array(n), gd = new Float64Array(n); let gc = 0, gha = 0, f = 0;
      for (let k = 0; k < N; k++) {
        const hI = H[k], aI = Aw[k], x = X[k], y = Y[k], w = W[k], l1 = c + ha + att[hI] - dfn[aI], l2 = c + att[aI] - dfn[hI], lam = Math.exp(l1), mu = Math.exp(l2);
        f -= w * (x * l1 - lam + y * l2 - mu - CONST[k]); const Aa = x - lam, Bb = y - mu;
        ga[hI] -= w * Aa; ga[aI] -= w * Bb; gd[aI] += w * Aa; gd[hI] += w * Bb; gc -= w * (Aa + Bb); gha -= w * Aa;
      }
      let sa = 0, sd = 0; for (let i = 0; i < n; i++) { f += reg * (att[i] * att[i] + dfn[i] * dfn[i]); ga[i] += 2 * reg * att[i]; gd[i] += 2 * reg * dfn[i]; sa += ga[i]; sd += gd[i]; } sa /= n; sd /= n;
      const g = new Float64Array(2 * n + 2); for (let i = 0; i < n; i++) { g[i] = ga[i] - sa; g[n + i] = gd[i] - sd; } g[2 * n] = gc; g[2 * n + 1] = gha; return [f, g];
    };
    const x0 = new Float64Array(2 * n + 2); x0[2 * n] = Math.log(Math.max(0.5, sum(Array.from(X)) / N)); x0[2 * n + 1] = 0.1;
    const th = A.lbfgs(fg, x0).x; let ma = 0, md = 0; for (let i = 0; i < n; i++) { ma += th[i]; md += th[n + i]; } ma /= n; md /= n;
    this.teams = idx; this.attack = {}; this.defense = {}; teams.forEach((t, i) => { this.attack[t] = th[i] - ma; this.defense[t] = th[n + i] - md; });
    this.c = th[2 * n]; this.ha = th[2 * n + 1]; this.nTrain = N; this.effectiveN = sum(Array.from(W)); this.fitted = true;
    let num = 0, den = 0; for (let k = 0; k < N; k++) { const lam = Math.exp(this.c + this.ha + this.attack[teams[H[k]]] - this.defense[teams[Aw[k]]]), mu = Math.exp(this.c + this.attack[teams[Aw[k]]] - this.defense[teams[H[k]]]), m = lam + mu; num += W[k] * (X[k] + Y[k] - m) ** 2; den += W[k] * m; }
    this.phi = clamp(num / den, 1, 2.5); return this;
  }
  expected(h, a) {
    if (!(h in this.teams) || !(a in this.teams)) throw new A.InsufficientData('Equipo sin historial: ' + (h in this.teams ? a : h));
    return [Math.exp(this.c + this.ha + this.attack[h] - this.defense[a]), Math.exp(this.c + this.attack[a] - this.defense[h])];
  }
  dist(h, a) { const [l, m] = this.expected(h, a); return totalDist(l + m, this.phi); }
}

/* ---------- catálogo de pronósticos ---------- */
const LINES = { goles: [1.5, 2.5, 3.5], corners: [7.5, 8.5, 9.5, 10.5, 11.5], tarjetas: [2.5, 3.5, 4.5, 5.5] };
const FAMS = ['resultado', 'doble', 'btts', 'goles', 'corners', 'tarjetas'], FAM_NAME = { resultado: 'Resultado (1X2)', doble: 'Doble oportunidad', btts: 'Ambos marcan', goles: 'Goles', corners: 'Córners', tarjetas: 'Tarjetas' };
const famOf = key => key === 'home' || key === 'draw' || key === 'away' ? 'resultado' : key.startsWith('dc_') ? 'doble' : key.startsWith('btts') ? 'btts' : key.startsWith('g_') ? 'goles' : key.startsWith('c_') ? 'corners' : 'tarjetas';
function hitFn(key) {
  const [a, b, c] = key.split('_'), line = parseFloat(c), tot = (x, y) => m => m[x] == null || m[y] == null ? null : (a === 'c' || a === 'y') && b === 'over' ? m[x] + m[y] > line : m[x] + m[y] < line;
  switch (key) {
    case 'home': return m => m.hg > m.ag; case 'draw': return m => m.hg === m.ag; case 'away': return m => m.hg < m.ag;
    case 'dc_1x': return m => m.hg >= m.ag; case 'dc_x2': return m => m.hg <= m.ag; case 'dc_12': return m => m.hg !== m.ag;
    case 'btts_yes': return m => m.hg > 0 && m.ag > 0; case 'btts_no': return m => !(m.hg > 0 && m.ag > 0);
  }
  if (a === 'g') return m => b === 'over' ? m.hg + m.ag > line : m.hg + m.ag < line;
  if (a === 'c') return tot('hc', 'ac'); return tot('hy', 'ay');
}
function label(key, h, a) {
  const m = { home: `Victoria de ${h}`, draw: 'Empate', away: `Victoria de ${a}`, dc_1x: `${h} o empate`, dc_x2: `${a} o empate`, dc_12: 'Gana alguno (sin empate)', btts_yes: 'Ambos equipos marcan: sí', btts_no: 'Ambos equipos marcan: no' }[key]; if (m) return m;
  const [k, d, l] = key.split('_'); return `${{ g: 'Goles', c: 'Córners', y: 'Tarjetas' }[k]}: ${d === 'over' ? 'más' : 'menos'} de ${lc(l)}`;
}
function catalog(models, h, a) {
  const out = [], P = models.dc.markets(h, a), add = (key, p) => out.push({ key, fam: famOf(key), p });
  add('home', P.home); add('draw', P.draw); add('away', P.away); add('dc_1x', P.home + P.draw); add('dc_x2', P.draw + P.away); add('dc_12', P.home + P.away); add('btts_yes', P.btts_yes); add('btts_no', P.btts_no);
  for (const l of LINES.goles) { add('g_over_' + l, P['over_' + l]); add('g_under_' + l, P['under_' + l]); }
  for (const [mk, pre, ls] of [['cor', 'c', LINES.corners], ['car', 'y', LINES.tarjetas]]) if (models[mk]) { const d = models[mk].dist(h, a); for (const l of ls) { const o = pOver(d, l); add(`${pre}_over_${l}`, o); add(`${pre}_under_${l}`, 1 - o); } }
  return out;
}
function fitModels(matches, asOfT = null) {
  const models = { dc: new A.DixonColes().fit(matches, asOfT) };
  try { models.cor = new RateModel().fit(matches, m => m.hc, m => m.ac, asOfT); } catch (e) { if (!(e instanceof A.InsufficientData)) throw e; }
  try { models.car = new RateModel().fit(matches, m => m.hy, m => m.ay, asOfT); } catch (e) { if (!(e instanceof A.InsufficientData)) throw e; }
  return models;
}

/* ---------- fiabilidad: cuando el modelo dijo X%, ¿acertó X%? (backtesting sin fuga de información) ---------- */
const NB = 20, emptyRel = () => Object.fromEntries(FAMS.map(f => [f, { n: new Array(NB).fill(0), h: new Array(NB).fill(0), ps: new Array(NB).fill(0) }]));
function addRel(rel, fam, p, hit) { const b = Math.min(NB - 1, Math.floor(p * NB)), r = rel[fam]; r.n[b]++; r.h[b] += hit; r.ps[b] += p; }
function mergeRel(a, b) { const o = emptyRel(); for (const f of FAMS) for (let i = 0; i < NB; i++) for (const k of ['n', 'h', 'ps']) o[f][k][i] = (a && a[f] ? a[f][k][i] : 0) + (b && b[f] ? b[f][k][i] : 0); return o; }
function lookupRel(rel, fam, p, minN = 40) {
  if (!rel || !rel[fam]) return null; const r = rel[fam]; let lo = Math.min(NB - 1, Math.floor(p * NB)), hi = lo, n = r.n[lo], h = r.h[lo], ps = r.ps[lo];
  while (n < minN && hi - lo < 4 && (lo > 0 || hi < NB - 1)) { if (lo > 0) { lo--; n += r.n[lo]; h += r.h[lo]; ps += r.ps[lo]; } if (n < minN && hi < NB - 1) { hi++; n += r.n[hi]; h += r.h[hi]; ps += r.ps[hi]; } }
  return n < 30 ? null : { rate: h / n, n, pmean: ps / n };
}
async function backtest(matches, o = {}, onProgress = () => {}) {
  const minTrain = o.minTrain ?? 300, step = o.stepDays ?? 45, ms = [...matches].sort((a, b) => a.t - b.t);
  if (ms.length <= minTrain) throw new A.InsufficientData('Pocos partidos para validar el modelo (se necesitan más de ' + minTrain + ')');
  const rel = emptyRel(), start = ms[minTrain].t, end = ms[ms.length - 1].t, total = Math.ceil((end - start + 1) / step); let done = 0, n = 0;
  for (let d = start; d <= end; d += step) {
    const block = ms.filter(m => m.t >= d && m.t < d + step), train = ms.filter(m => m.t < d);
    if (train.some(m => m.t >= d)) throw new Error('Fuga de información detectada');
    if (block.length) { let models = null; try { models = fitModels(train, d); } catch (e) { if (!(e instanceof A.InsufficientData)) throw e; }
      if (models) for (const m of block) { let cat; try { cat = catalog(models, m.h, m.a); } catch (e) { if (e instanceof A.InsufficientData) continue; throw e; }
        n++; for (const s of cat) { const hit = hitFn(s.key)(m); if (hit != null) addRel(rel, s.fam, s.p, hit ? 1 : 0); } } }
    done++; onProgress(done / total); await new Promise(r => setTimeout(r, 0));
  }
  return { rel, matches: n };
}

/* ---------- rachas y perfil de equipos ---------- */
const result_ = new Set(['resultado', 'doble']);
function streak(history, team, key, venue, last = 10) {
  const f = hitFn(key), rows = history.filter(m => (venue === 'any' ? (m.h === team || m.a === team) : venue === 'home' ? m.h === team : m.a === team)).sort((a, b) => b.t - a.t);
  let k = 0, n = 0; for (const m of rows) { if (n >= last) break; const x = f(m); if (x == null) continue; n++; if (x) k++; } return { k, n };
}
function profile(history, team) {
  const rows = history.filter(m => m.h === team || m.a === team).sort((a, b) => b.t - a.t).slice(0, 10), avg = (f) => { const v = rows.map(f).filter(x => x != null); return v.length ? sum(v) / v.length : null; };
  return { n: rows.length, goals: avg(m => m.hg + m.ag), scored: avg(m => m.h === team ? m.hg : m.ag), conceded: avg(m => m.h === team ? m.ag : m.hg),
    corners: avg(m => m.hc == null ? null : m.hc + m.ac), cornersFor: avg(m => m.hc == null ? null : (m.h === team ? m.hc : m.ac)), cards: avg(m => m.hy == null ? null : m.hy + m.ay), cardsFor: avg(m => m.hy == null ? null : (m.h === team ? m.hy : m.ay)),
    btts: avg(m => m.hg > 0 && m.ag > 0 ? 1 : 0) };
}

/* ---------- análisis de un partido ---------- */
const DEFAULT_CFG = { minP: 0.70, minGames: 10, topPerMatch: 3, relMinN: 40 };
function analyzeMatch(h, a, div, models, history, rel, cfgIn) {
  const cfg = Object.assign({}, DEFAULT_CFG, cfgIn), games = t => history.filter(m => m.h === t || m.a === t).length;
  const eh = games(h), ea = games(a), cat = catalog(models, h, a), picks = [];
  for (const s of cat) {
    const lk = lookupRel(rel, s.fam, s.p, cfg.relMinN), why = [];
    let rate = null, n = 0, se = 0, pCons = null; if (lk) { rate = lk.rate; n = lk.n; se = Math.sqrt(rate * (1 - rate) / n); pCons = Math.min(s.p, rate - se); }
    if (!lk) why.push('sin validación histórica suficiente para esta probabilidad');
    if (pCons != null && pCons < cfg.minP) why.push(`probabilidad prudente ${(pCons * 100).toFixed(0)}% inferior al mínimo ${(cfg.minP * 100).toFixed(0)}%`);
    if (Math.min(eh, ea) < cfg.minGames) why.push(`poco historial (${Math.min(eh, ea)} partidos)`);
    const venueH = result_.has(s.fam) ? 'home' : 'any', venueA = result_.has(s.fam) ? 'away' : 'any';
    picks.push({ id: `${div}|${h}|${a}|${s.key}`, div, home: h, away: a, key: s.key, fam: s.fam, label: label(s.key, h, a), p: s.p, relRate: rate, relN: n, pCons, minOdds: pCons ? 1 / pCons : 1 / s.p,
      streakH: streak(history, h, s.key, venueH), streakA: streak(history, a, s.key, venueA), recommended: !why.length, why });
  }
  picks.sort((x, y) => (y.recommended - x.recommended) || ((y.pCons ?? 0) - (x.pCons ?? 0)));
  const exp = { goals: models.dc.expectedGoals(h, a), corners: models.cor ? models.cor.expected(h, a) : null, cards: models.car ? models.car.expected(h, a) : null };
  return { home: h, away: a, div, picks, exp, profileH: profile(history, h), profileA: profile(history, a), dist: { corners: models.cor ? Array.from(models.cor.dist(h, a)).slice(0, 22) : null, cards: models.car ? Array.from(models.car.dist(h, a)).slice(0, 14) : null } };
}
function topPicks(an, cfgIn) {
  const cfg = Object.assign({}, DEFAULT_CFG, cfgIn), out = [];
  for (const m of an) { let c = 0; for (const p of m.picks) if (p.recommended) { if (c++ >= cfg.topPerMatch) break; out.push(Object.assign({ matchRef: m }, p)); } }
  return out.sort((x, y) => y.pCons - x.pCons);
}

/* ---------- explicación basada SOLO en números ---------- */
function explain(p, m, relAll) {
  const pc = x => (x * 100).toFixed(0) + '%', f1 = x => x == null ? 'n/d' : x.toFixed(1).replace('.', ','), L = [], isC = p.fam === 'corners', isY = p.fam === 'tarjetas', isG = p.fam === 'goles' || p.fam === 'btts';
  L.push(`El modelo estima un ${pc(p.p)} de probabilidad para «${p.label}».`);
  if (p.relRate != null) L.push(`Lo contrastamos con el pasado: en ${p.relN} pronósticos de ${FAM_NAME[p.fam].toLowerCase()} en los que el modelo dijo en torno a ${pc(p.p)}, se acertó el ${pc(p.relRate)}. Por prudencia usamos ${pc(p.pCons)} (restando el margen de error de esa comprobación).`);
  if (isC && m.exp.corners) L.push(`Se esperan unos ${f1(m.exp.corners[0] + m.exp.corners[1])} córners en total (${f1(m.exp.corners[0])} de ${m.home} y ${f1(m.exp.corners[1])} de ${m.away}). En sus últimos 10 partidos, ${m.home} promedia ${f1(m.profileH.corners)} córners por partido y ${m.away} ${f1(m.profileA.corners)}.`);
  if (isY && m.exp.cards) L.push(`Se esperan unas ${f1(m.exp.cards[0] + m.exp.cards[1])} tarjetas amarillas en total. En sus últimos 10 partidos, ${m.home} promedia ${f1(m.profileH.cards)} por partido y ${m.away} ${f1(m.profileA.cards)}.`);
  if (isG) L.push(`Se esperan ${f1(m.exp.goals[0])} goles de ${m.home} y ${f1(m.exp.goals[1])} de ${m.away}. Promedio de goles totales en sus últimos 10: ${f1(m.profileH.goals)} y ${f1(m.profileA.goals)}.`);
  if (p.streakH.n) L.push(`Racha: este mismo pronóstico se cumplió en ${p.streakH.k} de los últimos ${p.streakH.n} partidos de ${m.home}${result_.has(p.fam) ? ' como local' : ''} y en ${p.streakA.k} de los últimos ${p.streakA.n} de ${m.away}${result_.has(p.fam) ? ' como visitante' : ''}.`);
  L.push(`Cuota mínima para que merezca la pena: ${(p.minOdds).toFixed(2).replace('.', ',')}. Si tu casa paga menos, a largo plazo perderías dinero aunque aciertes mucho.`);
  L.push('Qué no sabe el modelo: alineaciones, lesiones, sanciones, árbitro, clima ni motivación. Revísalos antes de decidir.');
  return L;
}

/* ---------- seguimiento de pronósticos (solo se añade; se liquida solo con los resultados) ---------- */
class Tracker {
  constructor(storage, prefix = 'atlas_pk') { this.s = storage; this.kp = prefix + '_preds'; this.ko = prefix + '_outcomes'; }
  _get(k, d) { try { return JSON.parse(this.s.getItem(k)) ?? d; } catch (e) { return d; } }
  preds() { return this._get(this.kp, []); } outcomes() { return this._get(this.ko, {}); }
  add(p) { const all = this.preds(), id = `${p.runDate}|${p.id}`; if (all.some(x => x.id === id)) return false; all.push({ id, createdAt: new Date().toISOString(), runDate: p.runDate, div: p.div, home: p.home, away: p.away, key: p.key, fam: p.fam, label: p.label, p: p.p, pCons: p.pCons, matchT: p.matchT, kickoff: p.kickoff }); this.s.setItem(this.kp, JSON.stringify(all)); return true; }
  settle(results) {
    const outs = this.outcomes(); let n = 0;
    for (const p of this.preds()) { if (outs[p.id]) continue; for (const r of results) if (r.h === p.home && r.a === p.away && Math.abs(r.t - p.matchT) <= 1) { const x = hitFn(p.key)(r); if (x == null) break; outs[p.id] = { hit: x, hg: r.hg, ag: r.ag, hc: r.hc, ac: r.ac, hy: r.hy, ay: r.ay, at: new Date().toISOString() }; n++; break; } }
    this.s.setItem(this.ko, JSON.stringify(outs)); return n;
  }
  performance() {
    const outs = this.outcomes(), all = this.preds(), rows = all.filter(p => outs[p.id]).map(p => Object.assign({}, p, outs[p.id])); if (!rows.length) return { saved: all.length, settled: 0, byFam: {}, rows: [] };
    const hits = rows.filter(r => r.hit).length, byFam = {}; for (const r of rows) { const b = byFam[r.fam] = byFam[r.fam] || { n: 0, hits: 0, ps: 0 }; b.n++; b.hits += r.hit ? 1 : 0; b.ps += r.pCons ?? r.p; }
    return { saved: all.length, settled: rows.length, hits, hitRate: hits / rows.length, expected: sum(rows.map(r => r.pCons ?? r.p)) / rows.length, byFam, rows };
  }
}

/* ---------- ficheros de football-data.co.uk ---------- */
function ukToUtc(y, mo, d, hh, mm) { const guess = Date.UTC(y, mo - 1, d, hh, mm), f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }), p = Object.fromEntries(f.formatToParts(new Date(guess)).map(x => [x.type, x.value])); return guess - (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - guess); }
function parseFixtureList(text) {
  const rows = A.parseCSV(text); if (!rows.length || !('HomeTeam' in rows[0]) || !('AwayTeam' in rows[0])) throw new Error('faltan las columnas HomeTeam / AwayTeam'); const out = [];
  for (const r of rows) { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(r.Date || ''), tm = /^(\d{1,2}):(\d{2})$/.exec(r.Time || '00:00'); if (!m || !r.HomeTeam || !r.AwayTeam || (r.FTHG ?? '') !== '') continue; let y = +m[3]; if (y < 100) y += 2000;
    out.push({ div: r.Div || 'XX', home: r.HomeTeam, away: r.AwayTeam, kickoff: ukToUtc(y, +m[2], +m[1], tm ? +tm[1] : 0, tm ? +tm[2] : 0) }); }
  return out;
}
const isResultsFile = text => /(^|,)FTHG(,|$)/.test(text.slice(0, text.indexOf('\n') + 1));
function seasonCodes(nowMs, n = 3) { const d = new Date(nowMs), start = d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, yy = x => String(x % 100).padStart(2, '0'); return Array.from({ length: n }, (_, i) => yy(start - i) + yy(start - i + 1)); }
const seasonUrl = (season, div) => `https://www.football-data.co.uk/mmz4281/${season}/${div}.csv`;
const MAIN_DIVS = ['E0', 'E1', 'E2', 'E3', 'EC', 'SC0', 'SC1', 'SC2', 'SC3', 'D1', 'D2', 'I1', 'I2', 'SP1', 'SP2', 'F1', 'F2', 'N1', 'B1', 'P1', 'T1', 'G1'];

return { RateModel, totalDist, pOver, lgamma, catalog, fitModels, backtest, emptyRel, mergeRel, addRel, lookupRel, streak, profile, analyzeMatch, topPicks, explain, Tracker, hitFn, label, famOf, FAMS, FAM_NAME, LINES, DEFAULT_CFG, parseFixtureList, isResultsFile, seasonCodes, seasonUrl, ukToUtc, MAIN_DIVS };
})();
if (typeof module !== 'undefined') module.exports = PK;
