/* ATLAS AI · núcleo de cálculo (sin dependencias). Todo se ejecuta en el navegador. */
const ATLAS = (() => {
'use strict';

/* ---------- utilidades ---------- */
const LOGF = [0]; for (let i = 1; i <= 40; i++) LOGF[i] = LOGF[i - 1] + Math.log(i);
const pois = (k, l) => Math.exp(-l + k * Math.log(l) - LOGF[k]);
class InsufficientData extends Error {}
const sum = a => a.reduce((x, y) => x + y, 0);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* ---------- fórmulas de valor ---------- */
const implied = o => { if (!(o > 1)) throw new Error('La cuota decimal debe ser mayor que 1'); return 1 / o; };
const ev = (p, o) => p * (o - 1) - (1 - p);
const fairOdds = p => 1 / p;
const minOdds = (p, minEv = 0) => (1 + minEv) / p;
const overround = odds => sum(odds.map(implied)) - 1;
function removeMargin(odds, method = 'power') {
  const raw = odds.map(implied), tot = sum(raw);
  if (method === 'proportional' || tot <= 1) return raw.map(p => p / tot);   // margen nulo o negativo (cuota errónea): se normaliza
  let lo = 1, hi = 10;
  for (let i = 0; i < 100; i++) { const k = (lo + hi) / 2; if (sum(raw.map(p => Math.pow(p, k))) > 1) lo = k; else hi = k; }
  const k = (lo + hi) / 2; return raw.map(p => Math.pow(p, k));
}
const kelly = (p, o, frac = 0.25) => Math.max(0, (p * (o - 1) - (1 - p)) / (o - 1)) * frac;

/* ---------- matriz de marcadores (Poisson / Dixon-Coles) ---------- */
function tau(i, j, lam, mu, rho) {
  if (i === 0 && j === 0) return 1 - lam * mu * rho;
  if (i === 0 && j === 1) return 1 + lam * rho;
  if (i === 1 && j === 0) return 1 + mu * rho;
  if (i === 1 && j === 1) return 1 - rho;
  return 1;
}
function scoreMatrix(lam, mu, rho = 0, maxG = 10) {
  if (!(lam > 0) || !(mu > 0)) throw new Error('Goles esperados deben ser positivos');
  const m = []; let tot = 0;
  for (let i = 0; i <= maxG; i++) { m.push([]); for (let j = 0; j <= maxG; j++) { const p = pois(i, lam) * pois(j, mu) * Math.max(tau(i, j, lam, mu, rho), 1e-10); m[i].push(p); tot += p; } }
  return m.map(r => r.map(p => p / tot));
}
const LINES = [0.5, 1.5, 2.5, 3.5, 4.5];
function marketProbs(m) {
  const o = { home: 0, draw: 0, away: 0, btts_yes: 0 }; const over = {}; LINES.forEach(l => over[l] = 0);
  for (let i = 0; i < m.length; i++) for (let j = 0; j < m.length; j++) {
    const p = m[i][j];
    if (i > j) o.home += p; else if (i === j) o.draw += p; else o.away += p;
    if (i > 0 && j > 0) o.btts_yes += p;
    for (const l of LINES) if (i + j > l) over[l] += p;
  }
  o.btts_no = 1 - o.btts_yes;
  for (const l of LINES) { o['over_' + l] = over[l]; o['under_' + l] = 1 - over[l]; }
  return o;
}
const MARKET_LABELS = { home: ['1X2', 'Victoria local'], draw: ['1X2', 'Empate'], away: ['1X2', 'Victoria visitante'],
  btts_yes: ['Ambos marcan', 'Sí'], btts_no: ['Ambos marcan', 'No'] };
for (const l of LINES) { const lc = String(l).replace('.', ','); MARKET_LABELS['over_' + l] = ['Goles', 'Más de ' + lc]; MARKET_LABELS['under_' + l] = ['Goles', 'Menos de ' + lc]; }

/* ---------- optimizador L-BFGS ---------- */
function lbfgs(fg, x0, o = {}) {
  const maxIter = o.maxIter || 300, M = 8;
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  let x = Float64Array.from(x0), [f, g] = fg(x); const S = [], Y = [];
  for (let it = 0; it < maxIter; it++) {
    let gmax = 0; for (const v of g) gmax = Math.max(gmax, Math.abs(v));
    if (gmax < 1e-6 * (1 + Math.abs(f))) break;
    const q = Float64Array.from(g), al = [];
    for (let i = S.length - 1; i >= 0; i--) { const r = 1 / dot(Y[i], S[i]); const a = r * dot(S[i], q); al[i] = a; for (let k = 0; k < q.length; k++) q[k] -= a * Y[i][k]; }
    const gamma = S.length ? dot(S[S.length - 1], Y[S.length - 1]) / dot(Y[S.length - 1], Y[S.length - 1]) : 1 / (Math.sqrt(dot(g, g)) + 1e-12);
    for (let k = 0; k < q.length; k++) q[k] *= gamma;
    for (let i = 0; i < S.length; i++) { const r = 1 / dot(Y[i], S[i]); const b = r * dot(Y[i], q); for (let k = 0; k < q.length; k++) q[k] += S[i][k] * (al[i] - b); }
    let d = q.map(v => -v); if (dot(d, g) >= 0) { d = g.map(v => -v / (Math.sqrt(dot(g, g)) + 1e-12)); S.length = 0; Y.length = 0; }
    let t = 1, xn, fn, gn, ok = false; const gd = dot(g, d);
    for (let ls = 0; ls < 40; ls++) {
      xn = x.map((v, i) => v + t * d[i]); [fn, gn] = fg(xn);
      if (isFinite(fn) && fn <= f + 1e-4 * t * gd) { ok = true; break; } t *= 0.5;
    }
    if (!ok) break;
    const s = xn.map((v, i) => v - x[i]), y = gn.map((v, i) => v - g[i]);
    if (dot(s, y) > 1e-10) { S.push(s); Y.push(y); if (S.length > M) { S.shift(); Y.shift(); } }
    const df = Math.abs(f - fn); x = xn; f = fn; g = gn;
    if (df < 1e-12 * (1 + Math.abs(f))) break;
  }
  return { x, f };
}

/* ---------- Dixon-Coles con ponderación temporal ---------- */
class DixonColes {
  constructor(o = {}) { this.xi = o.xi ?? 0.0019; this.reg = o.reg ?? 1; this.maxGoals = 10; this.minMatches = o.minMatches ?? 60; this.fitted = false; this.name = 'dixon_coles'; }
  fit(matches, asOfT = null) {
    const use = matches.filter(m => asOfT == null || m.t < asOfT);
    if (use.length < this.minMatches) throw new InsufficientData(`Se necesitan al menos ${this.minMatches} partidos; hay ${use.length}`);
    let mx = -Infinity; for (const m of use) if (m.t > mx) mx = m.t;
    const ref = asOfT ?? (mx + 1);
    const teams = [...new Set(use.flatMap(m => [m.h, m.a]))].sort(); const idx = {}; teams.forEach((t, i) => idx[t] = i);
    const n = teams.length, N = use.length;
    const H = Int32Array.from(use, m => idx[m.h]), A = Int32Array.from(use, m => idx[m.a]);
    const HG = Int32Array.from(use, m => m.hg), AG = Int32Array.from(use, m => m.ag);
    const W = Float64Array.from(use, m => Math.exp(-this.xi * (ref - m.t)));
    const CONST = Float64Array.from(use, m => LOGF[Math.min(m.hg, 40)] + LOGF[Math.min(m.ag, 40)]);
    const reg = this.reg;
    const fg = th => {
      let ma = 0, md = 0; for (let i = 0; i < n; i++) { ma += th[i]; md += th[n + i]; } ma /= n; md /= n;
      const att = new Float64Array(n), dfn = new Float64Array(n);
      for (let i = 0; i < n; i++) { att[i] = th[i] - ma; dfn[i] = th[n + i] - md; }
      const c = th[2 * n], ha = th[2 * n + 1], tt = Math.tanh(th[2 * n + 2]), rho = 0.3 * tt;
      const ga = new Float64Array(n), gd = new Float64Array(n); let gc = 0, gha = 0, grho = 0, f = 0;
      for (let k = 0; k < N; k++) {
        const hI = H[k], aI = A[k], x = HG[k], y = AG[k], w = W[k];
        const l1 = c + ha + att[hI] - dfn[aI], l2 = c + att[aI] - dfn[hI], lam = Math.exp(l1), mu = Math.exp(l2);
        let ll = x * l1 - lam + y * l2 - mu - CONST[k], Aa = x - lam, Bb = y - mu, dr = 0;
        if (x <= 1 && y <= 1) {
          let t;
          if (x === 0 && y === 0) { t = 1 - lam * mu * rho; if (t > 1e-10) { const e = -lam * mu * rho / t; Aa += e; Bb += e; dr = -lam * mu / t; } }
          else if (x === 0 && y === 1) { t = 1 + lam * rho; if (t > 1e-10) { Aa += lam * rho / t; dr = lam / t; } }
          else if (x === 1 && y === 0) { t = 1 + mu * rho; if (t > 1e-10) { Bb += mu * rho / t; dr = mu / t; } }
          else { t = 1 - rho; dr = -1 / t; }
          ll += Math.log(Math.max(t, 1e-10));
        }
        f -= w * ll; ga[hI] -= w * Aa; ga[aI] -= w * Bb; gd[aI] += w * Aa; gd[hI] += w * Bb;
        gc -= w * (Aa + Bb); gha -= w * Aa; grho -= w * dr;
      }
      let sa = 0, sd = 0;
      for (let i = 0; i < n; i++) { f += reg * (att[i] * att[i] + dfn[i] * dfn[i]); ga[i] += 2 * reg * att[i]; gd[i] += 2 * reg * dfn[i]; sa += ga[i]; sd += gd[i]; }
      sa /= n; sd /= n;
      const g = new Float64Array(2 * n + 3);
      for (let i = 0; i < n; i++) { g[i] = ga[i] - sa; g[n + i] = gd[i] - sd; }
      g[2 * n] = gc; g[2 * n + 1] = gha; g[2 * n + 2] = grho * 0.3 * (1 - tt * tt);
      return [f, g];
    };
    this._fg = fg; this._n = n;
    const x0 = new Float64Array(2 * n + 3); x0[2 * n] = 0.2; x0[2 * n + 1] = 0.2; x0[2 * n + 2] = Math.atanh(-0.05 / 0.3);
    const res = lbfgs(fg, x0);
    const th = res.x; let ma = 0, md = 0; for (let i = 0; i < n; i++) { ma += th[i]; md += th[n + i]; } ma /= n; md /= n;
    this.teams = idx; this.attack = {}; this.defense = {};
    teams.forEach((t, i) => { this.attack[t] = th[i] - ma; this.defense[t] = th[n + i] - md; });
    this.intercept = th[2 * n]; this.homeAdv = th[2 * n + 1]; this.rho = 0.3 * Math.tanh(th[2 * n + 2]);
    this.nTrain = N; this.effectiveN = sum(Array.from(W)); this.trainEnd = mx; this.fitted = true; return this;
  }
  expectedGoals(h, a) {
    if (!this.fitted) throw new Error('Modelo sin ajustar');
    if (!(h in this.teams) || !(a in this.teams)) throw new InsufficientData('Equipo sin historial: ' + (h in this.teams ? a : h));
    return [Math.exp(this.intercept + this.homeAdv + this.attack[h] - this.defense[a]), Math.exp(this.intercept + this.attack[a] - this.defense[h])];
  }
  matrix(h, a) { const [l, m] = this.expectedGoals(h, a); return scoreMatrix(l, m, this.rho, this.maxGoals); }
  markets(h, a) { return marketProbs(this.matrix(h, a)); }
  predict1x2(h, a) { const p = this.markets(h, a); return [p.home, p.draw, p.away]; }
  fit_(m, t) { return this.fit(m, t); }
}

/* ---------- Elo y referencia ---------- */
class Elo {
  constructor(o = {}) { this.k = o.k ?? 20; this.ha = o.ha ?? 60; this.nu = o.nu ?? 0.7; this.base = 1500; this.r = {}; this.name = 'elo'; }
  fit(matches, asOfT = null) {
    this.r = {};
    for (const m of matches.filter(m => asOfT == null || m.t < asOfT).sort((x, y) => x.t - y.t)) {
      const rh = this.r[m.h] ?? this.base, ra = this.r[m.a] ?? this.base;
      const e = 1 / (1 + Math.pow(10, -(rh + this.ha - ra) / 400)), s = m.hg > m.ag ? 1 : m.hg === m.ag ? 0.5 : 0;
      const gd = Math.abs(m.hg - m.ag), mult = gd <= 1 ? 1 : (11 + gd) / 8, d = this.k * mult * (s - e);
      this.r[m.h] = rh + d; this.r[m.a] = ra - d;
    }
    return this;
  }
  predict1x2(h, a) {
    if (!(h in this.r) || !(a in this.r)) throw new InsufficientData('Equipo sin historial');
    const dr = this.r[h] + this.ha - this.r[a], gh = Math.pow(10, dr / 800), ga = Math.pow(10, -dr / 800), d = gh + ga + this.nu;
    return [gh / d, this.nu / d, ga / d];
  }
}
class Baseline {
  constructor() { this.name = 'baseline'; }
  fit(matches, asOfT = null) {
    const u = matches.filter(m => asOfT == null || m.t < asOfT); if (!u.length) throw new InsufficientData('Sin datos');
    const c = [0, 0, 0]; u.forEach(m => c[m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2]++);
    this.p = c.map(x => (x + 1) / (u.length + 3)); return this;
  }
  predict1x2() { return this.p; }
}
const outcome = m => m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2;

/* ---------- métricas ---------- */
const logLoss = (P, Y) => -sum(P.map((p, i) => Math.log(Math.max(p[Y[i]], 1e-12)))) / P.length;
const brier = (P, Y) => sum(P.map((p, i) => sum(p.map((v, k) => (v - (k === Y[i] ? 1 : 0)) ** 2)))) / P.length;
function ece(p, y, bins = 10) {
  const B = Array.from({ length: bins }, () => ({ n: 0, sp: 0, sy: 0 }));
  p.forEach((v, i) => { const b = B[clamp(Math.floor(v * bins), 0, bins - 1)]; b.n++; b.sp += v; b.sy += y[i]; });
  return sum(B.filter(b => b.n).map(b => (b.n / p.length) * Math.abs(b.sy / b.n - b.sp / b.n)));
}
const clv = (taken, closing) => taken / closing - 1;
function maxDrawdown(eq) { let pk = -Infinity, md = 0; for (const e of eq) { pk = Math.max(pk, e); md = Math.max(md, (pk - e) / pk); } return md; }

/* ---------- backtesting walk-forward SIN fuga de información ---------- */
async function walkForward(matches, factories, o = {}, onProgress = () => {}) {
  const minTrain = o.minTrain ?? 150, step = o.stepDays ?? 30;
  const ms = [...matches].sort((a, b) => a.t - b.t);
  if (ms.length <= minTrain) throw new InsufficientData('Pocos partidos para backtesting');
  const start = ms[minTrain].t, end = ms[ms.length - 1].t, names = Object.keys(factories);
  const R = {}; names.forEach(n => R[n] = { P: [], Y: [], K: [] });
  const total = Math.ceil((end - start + 1) / step); let done = 0;
  for (let d = start; d <= end; d += step) {
    const block = ms.filter(m => m.t >= d && m.t < d + step), train = ms.filter(m => m.t < d);
    if (train.some(m => m.t >= d)) throw new Error('Fuga de información detectada');
    if (block.length && train.length >= minTrain) for (const n of names) {
      let model; try { model = factories[n]().fit(train, d); } catch (e) { if (e instanceof InsufficientData) continue; throw e; }
      for (const m of block) { try { R[n].P.push(model.predict1x2(m.h, m.a)); R[n].Y.push(outcome(m)); R[n].K.push(`${m.d}|${m.h}|${m.a}`); } catch (e) { if (!(e instanceof InsufficientData)) throw e; } }
    }
    done++; onProgress(done / total); await new Promise(r => setTimeout(r, 0));
  }
  let common = null; for (const n of names) { const s = new Set(R[n].K); common = common ? new Set([...common].filter(k => s.has(k))) : s; }
  const report = {};
  for (const n of names) {
    const idx = R[n].K.map((k, i) => common.has(k) ? i : -1).filter(i => i >= 0); if (!idx.length) continue;
    const P = idx.map(i => R[n].P[i]), Y = idx.map(i => R[n].Y[i]);
    report[n] = { n: idx.length, brier: brier(P, Y), logLoss: logLoss(P, Y), eceHome: ece(P.map(p => p[0]), Y.map(y => y === 0 ? 1 : 0)) };
  }
  return { report, raw: R };
}
function evaluateVsMarket(raw, odds, minEv = 0.03) {
  const mp = [], mk = [], yy = [], profit = [], clvs = [];
  raw.P.forEach((p, i) => {
    const ho = odds[raw.K[i]]; if (!ho || !ho.closing) return;
    mp.push(p); mk.push(removeMargin(ho.closing)); yy.push(raw.Y[i]);
    if (ho.taken) for (let k = 0; k < 3; k++) if (ev(p[k], ho.taken[k]) >= minEv) { profit.push(raw.Y[i] === k ? ho.taken[k] - 1 : -1); clvs.push(clv(ho.taken[k], ho.closing[k])); }
  });
  if (!yy.length) return { n: 0, nota: 'Los CSV no traen cuotas de cierre: no se puede comparar con el mercado.' };
  const o = { n: yy.length, logLossModelo: logLoss(mp, yy), logLossMercado: logLoss(mk, yy), apuestas: profit.length };
  o.modeloMejorQueMercado = o.logLossModelo < o.logLossMercado;
  if (profit.length) { o.yieldSimulado = sum(profit) / profit.length; o.clvMedio = sum(clvs) / clvs.length; }
  return o;
}

/* ---------- Monte Carlo reproducible ---------- */
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function wilson(k, n, z = 1.96) { if (!n) return [0, 1]; const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - h), Math.min(1, c + h)]; }
function simulate(lam, mu, rho = 0, n = 10000, seed = 42, maxG = 10) {
  const m = scoreMatrix(lam, mu, rho, maxG), sz = m.length, cdf = []; let acc = 0;
  for (let i = 0; i < sz; i++) for (let j = 0; j < sz; j++) { acc += m[i][j]; cdf.push(acc); }
  const rnd = mulberry32(seed), cnt = {}, c = { home: 0, draw: 0, away: 0, btts_yes: 0 }; LINES.forEach(l => c['over_' + l] = 0); const sc = new Map();
  for (let s = 0; s < n; s++) {
    const u = rnd() * acc; let lo = 0, hi = cdf.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < u) lo = mid + 1; else hi = mid; }
    const i = Math.floor(lo / sz), j = lo % sz;
    if (i > j) c.home++; else if (i === j) c.draw++; else c.away++; if (i > 0 && j > 0) c.btts_yes++;
    for (const l of LINES) if (i + j > l) c['over_' + l]++; const key = i + '-' + j; sc.set(key, (sc.get(key) || 0) + 1);
  }
  const out = { n, seed };
  const put = (k, v) => { const [lo, hi] = wilson(v, n); out[k] = { p: v / n, lo, hi }; };
  for (const k of ['home', 'draw', 'away', 'btts_yes']) put(k, c[k]); put('btts_no', n - c.btts_yes);
  for (const l of LINES) { put('over_' + l, c['over_' + l]); put('under_' + l, n - c['over_' + l]); }
  out.topScores = [...sc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([s, v]) => ({ score: s, freq: v / n }));
  return out;
}

/* ---------- calidad y detector de valor ---------- */
const WEIGHTS = { source_quality: .15, data_availability: .15, sample_size: .15, calibration: .15, stability: .10, model_consensus: .15, uncertainty: .10, context: .05 };
function qualityScore(c) {
  const missing = Object.keys(WEIGHTS).filter(k => !(k in c)); let t = 0;
  for (const [k, w] of Object.entries(WEIGHTS)) t += w * clamp(c[k] ?? 0, 0, 1);
  const score = Math.round(t * 1000) / 10;
  return { score, category: score >= 90 ? 'evidencia excelente' : score >= 75 ? 'evidencia sólida' : score >= 60 ? 'evidencia moderada' : 'evidencia insuficiente', missing };
}
const DEFAULT_CFG = { minEv: .03, minOdds: 1.3, maxOdds: 10, minProb: .05, minQuality: 60, z: 1, maxOddsAgeMin: 60 };
function probSd(p, effN, modelProbs) {
  let v = p * (1 - p) / Math.max(effN, 1);
  if (modelProbs && modelProbs.length > 1) { const mean = sum(modelProbs) / modelProbs.length; v += sum(modelProbs.map(x => (x - mean) ** 2)) / modelProbs.length; }
  return Math.sqrt(v);
}
function riskLevel(p, sd, o) { const rel = p > 0 ? sd / p : 1; return rel < .10 && o < 3 ? 'bajo' : rel < .20 && o < 6 ? 'medio' : 'alto'; }
function evaluate(market, selection, p, sd, quality, quotes, cfg = DEFAULT_CFG, nowMs = Date.now()) {
  if (!quotes || !quotes.length) return null;
  const rk = [...quotes].sort((a, b) => b.odds - a.odds), best = rk[0];
  const noVig = best.full && best.idx != null ? removeMargin(best.full)[best.idx] : null;
  const imp = implied(best.odds), e = ev(p, best.odds), pc = clamp(p - cfg.z * sd, 1e-4, 1), ec = ev(pc, best.odds), why = [];
  if (e < cfg.minEv) why.push(`EV ${(e * 100).toFixed(1)}% inferior al mínimo ${(cfg.minEv * 100).toFixed(1)}%`);
  if (ec <= 0) why.push('el EV deja de ser positivo al tener en cuenta la incertidumbre');
  if (best.odds < cfg.minOdds || best.odds > cfg.maxOdds) why.push('cuota fuera del rango configurado');
  if (p < cfg.minProb) why.push('probabilidad estimada demasiado baja');
  if (quality < cfg.minQuality) why.push(`calidad de datos ${quality.toFixed(0)} inferior a ${cfg.minQuality}`);
  if (nowMs - best.at > cfg.maxOddsAgeMin * 60000) why.push('cuota desactualizada');
  return { market, selection, modelProb: p, probSd: sd, quality, bestBook: best.book, bestAt: best.at, bestOdds: best.odds, secondOdds: rk[1] ? rk[1].odds : null,
    meanOdds: sum(quotes.map(q => q.odds)) / quotes.length, nBooks: quotes.length, impliedProb: imp, noVigProb: noVig, probDiff: p - (noVig ?? imp), fairOdds: fairOdds(p),
    minAcceptable: minOdds(p, cfg.minEv), ev: e, evCons: ec, risk: riskLevel(p, sd, best.odds), rank: ec * quality / 100, recommended: !why.length, why, key: '' };
}

/* ---------- análisis de un partido ---------- */
const QUALITY_DEFAULTS = { source_quality: .7, data_availability: .6, context: 0 };
function analyzeFixture(h, a, dc, elo, quotes, ctx, cfg = DEFAULT_CFG, nowMs = Date.now()) {
  let lam, mu; try { [lam, mu] = dc.expectedGoals(h, a); } catch (e) { if (e instanceof InsufficientData) return { home: h, away: a, status: 'sin_datos', reason: e.message, opps: [] }; throw e; }
  const probs = dc.markets(h, a); let eloP = null; try { eloP = elo ? elo.predict1x2(h, a) : null; } catch (e) { eloP = null; }
  const dcP = [probs.home, probs.draw, probs.away], gap = eloP ? Math.max(...dcP.map((v, i) => Math.abs(v - eloP[i]))) : null;
  const consensus = gap == null ? .5 : Math.max(0, 1 - 4 * gap);
  const shifts = [.95, 1.05].map(f => { const pm = marketProbs(scoreMatrix(lam * f, mu / f, dc.rho, dc.maxGoals)); return Math.max(...['home', 'draw', 'away'].map(k => Math.abs(pm[k] - probs[k]))); });
  const stability = Math.max(0, 1 - Math.max(...shifts) / .05), sdRef = probSd(probs.home, dc.effectiveN / 4);
  const comps = Object.assign({}, ctx, { sample_size: Math.min(1, dc.effectiveN / 600), model_consensus: consensus, stability, uncertainty: Math.max(0, 1 - sdRef / .10) });
  const q = qualityScore(comps), opps = [];
  for (const [key, qs] of Object.entries(quotes || {})) {
    if (!(key in probs) || !MARKET_LABELS[key]) continue; const p = probs[key], set = [p];
    if (eloP && ['home', 'draw', 'away'].includes(key)) set.push(eloP[['home', 'draw', 'away'].indexOf(key)]);
    const sd = probSd(p, dc.effectiveN / 4, set), [mk, sel] = MARKET_LABELS[key];
    const o = evaluate(mk, sel, p, sd, q.score, qs, cfg, nowMs); if (o) { o.key = key; opps.push(o); }
  }
  return { home: h, away: a, status: 'ok', expectedGoals: [lam, mu], probs, quality: q, opps, eloP, gap, rho: dc.rho };
}
const rankOpps = o => o.filter(x => x.recommended).sort((a, b) => b.rank - a.rank);

/* ---------- texto explicativo basado SOLO en datos calculados ---------- */
function narrative(r) {
  if (r.status !== 'ok') return [`No se puede analizar: ${r.reason}.`];
  const p = r.probs, pc = x => (x * 100).toFixed(0) + '%', L = [];
  const c2 = x => x.toFixed(2).replace('.', ',');
  L.push(`El modelo espera ${c2(r.expectedGoals[0])} goles de ${r.home} y ${c2(r.expectedGoals[1])} de ${r.away}.`);
  L.push(`Probabilidades estimadas: ${r.home} ${pc(p.home)}, empate ${pc(p.draw)}, ${r.away} ${pc(p.away)}. Más de 2,5 goles: ${pc(p['over_2.5'])}. Ambos marcan: ${pc(p.btts_yes)}.`);
  if (r.eloP) L.push(`El modelo Elo, independiente, estima ${pc(r.eloP[0])} / ${pc(r.eloP[1])} / ${pc(r.eloP[2])}: ${r.gap <= .05 ? 'ambos modelos coinciden (diferencia máxima ' + (r.gap * 100).toFixed(0) + ' puntos), lo que aumenta la fiabilidad de la estimación' : r.gap <= .10 ? 'hay un acuerdo razonable (diferencia máxima ' + (r.gap * 100).toFixed(0) + ' puntos)' : 'hay una discrepancia relevante entre modelos (' + (r.gap * 100).toFixed(0) + ' puntos): conviene desconfiar de este análisis'}.`);
  const rec = rankOpps(r.opps), dis = r.opps.filter(o => !o.recommended);
  if (rec.length) L.push(`Mercados que superan los filtros: ${rec.map(o => `${o.market} ${o.selection} a ${o.bestOdds.toFixed(2).replace('.', ',')} (${o.bestBook}, EV ${(o.ev * 100).toFixed(1).replace('.', ',')}%)`).join('; ')}.`);
  else L.push('Ningún mercado supera los filtros configurados en este partido.');
  if (dis.length) { const cnt = {}; dis.forEach(o => o.why.forEach(w => { const k = w.replace(/[\d.,]+%?/g, '#'); cnt[k] = (cnt[k] || 0) + 1; })); const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]; L.push(`${dis.length} mercados descartados; motivo más frecuente: ${top[0].replace(/#/g, 'X')}.`); }
  L.push(`Calidad de datos ${r.quality.score.toFixed(0)}/100 (${r.quality.category}). No se han usado lesiones, alineaciones ni xG: el modelo solo conoce resultados históricos.`);
  L.push('Una estimación con EV positivo no es una predicción segura: el resultado de un partido es incierto y las cuotas ya incorporan mucha información.');
  return L;
}

/* ---------- emparejado prudente de nombres ---------- */
const ALIASES = { 'man united': 'manchester united', 'man city': 'manchester city', wolves: 'wolverhampton wanderers', spurs: 'tottenham hotspur', tottenham: 'tottenham hotspur', newcastle: 'newcastle united', "nott'm forest": 'nottingham forest', 'notts forest': 'nottingham forest', 'west ham': 'west ham united', brighton: 'brighton and hove albion', leeds: 'leeds united', leicester: 'leicester city', 'ath madrid': 'atletico madrid', 'ath bilbao': 'athletic club', 'athletic bilbao': 'athletic club', betis: 'real betis', sociedad: 'real sociedad', celta: 'celta vigo', vallecano: 'rayo vallecano', espanol: 'espanyol', inter: 'inter milan', internazionale: 'inter milan', milan: 'ac milan', verona: 'hellas verona', roma: 'as roma', "m'gladbach": 'borussia monchengladbach', leverkusen: 'bayer leverkusen', dortmund: 'borussia dortmund', 'ein frankfurt': 'eintracht frankfurt', 'paris sg': 'paris saint germain', psg: 'paris saint germain', 'st etienne': 'saint etienne', marseille: 'olympique marseille', lyon: 'olympique lyonnais', 'sp lisbon': 'sporting cp', 'sporting lisbon': 'sporting cp', porto: 'fc porto', benfica: 'sl benfica' };
const NOISE = new Set(['fc', 'cf', 'cd', 'ud', 'sd', 'rcd', 'afc', 'sc', 'ac', 'as', 'ss', 'ssc', '1899', '04', '05', 'fk']);
function normName(s) { s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').trim().replace(/\s+/g, ' '); return ALIASES[s] || s; }
const core = s => normName(s).split(' ').filter(t => !NOISE.has(t)).join(' ');
function dice(a, b) { if (a === b) return 1; const bg = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; }; const A = bg(a), B = bg(b); let inter = 0; for (const [g, c] of A) inter += Math.min(c, B.get(g) || 0); return (a.length < 2 || b.length < 2) ? 0 : 2 * inter / (a.length + b.length - 2); }
function matchTeam(name, known, cutoff = .8) {
  const t = core(name), cs = known.map(k => [k, core(k)]), ex = cs.filter(([, c]) => c === t); if (ex.length === 1) return ex[0][0];
  const sc = cs.map(([k, c]) => [dice(t, c), k]).sort((x, y) => y[0] - x[0]);
  return sc.length && sc[0][0] >= cutoff && (sc.length === 1 || sc[0][0] - sc[1][0] > .05) ? sc[0][1] : null;
}

/* ---------- CSV de football-data.co.uk ---------- */
const LEAGUES = { SP1: 'LaLiga EA Sports', SP2: 'LaLiga Hypermotion', E0: 'Premier League', E1: 'Championship', E2: 'League One', E3: 'League Two', SC0: 'Escocia Premiership', SC1: 'Escocia Championship',
  I1: 'Serie A', I2: 'Serie B', D1: 'Bundesliga', D2: '2. Bundesliga', F1: 'Ligue 1', F2: 'Ligue 2', N1: 'Eredivisie', B1: 'Bélgica Pro League', P1: 'Primeira Liga', T1: 'Turquía Süper Lig', G1: 'Grecia Super League',
  ARG: 'Argentina Primera', BRA: 'Brasil Série A', CHN: 'China Super League', JPN: 'Japón J1 League', MEX: 'México Liga MX', USA: 'EE. UU. MLS', SWE: 'Suecia Allsvenskan', NOR: 'Noruega Eliteserien',
  DNK: 'Dinamarca Superliga', FIN: 'Finlandia Veikkausliiga', POL: 'Polonia Ekstraklasa', AUT: 'Austria Bundesliga', SWZ: 'Suiza Super League', IRL: 'Irlanda Premier Division', ROU: 'Rumanía Liga 1', RUS: 'Rusia Premier Liga' };
/* ficheros de football-data.co.uk: por temporada (mmz4281/AAAA/CÓDIGO.csv) o uno solo con todas las temporadas (new/CÓDIGO.csv) */
const FD_NEW = new Set(['ARG', 'AUT', 'BRA', 'CHN', 'DNK', 'FIN', 'IRL', 'JPN', 'MEX', 'NOR', 'POL', 'ROU', 'RUS', 'SWE', 'SWZ', 'USA']);
const ODDS_KEYS = { SP1: 'soccer_spain_la_liga', SP2: 'soccer_spain_segunda_division', E0: 'soccer_epl', E1: 'soccer_efl_champ', E2: 'soccer_england_league1', E3: 'soccer_england_league2', SC0: 'soccer_spl',
  I1: 'soccer_italy_serie_a', I2: 'soccer_italy_serie_b', D1: 'soccer_germany_bundesliga', D2: 'soccer_germany_bundesliga2', F1: 'soccer_france_ligue_one', F2: 'soccer_france_ligue_two', N1: 'soccer_netherlands_eredivisie',
  B1: 'soccer_belgium_first_div', P1: 'soccer_portugal_primeira_liga', T1: 'soccer_turkey_super_league', G1: 'soccer_greece_super_league', ARG: 'soccer_argentina_primera_division', BRA: 'soccer_brazil_campeonato',
  CHN: 'soccer_china_superleague', JPN: 'soccer_japan_j_league', MEX: 'soccer_mexico_ligamx', USA: 'soccer_usa_mls', SWE: 'soccer_sweden_allsvenskan', NOR: 'soccer_norway_eliteserien', DNK: 'soccer_denmark_superliga',
  FIN: 'soccer_finland_veikkausliiga', POL: 'soccer_poland_ekstraklasa', AUT: 'soccer_austria_bundesliga', SWZ: 'soccer_switzerland_superleague', IRL: 'soccer_league_of_ireland', ROU: 'soccer_romania_liga1', RUS: 'soccer_russia_premier_league' };
const KEY_TO_DIV = Object.fromEntries(Object.entries(ODDS_KEYS).map(([d, k]) => [k, d]));
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, ''); const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c; }
  if (f.length || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift() || []; return rows.filter(r => r.length > 3).map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}
function parseDate(s) { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s || ''); if (!m) return null; let y = +m[3]; if (y < 100) y += 2000; const t = Date.UTC(y, +m[2] - 1, +m[1]) / 86400000; return { t, d: new Date(t * 86400000).toISOString().slice(0, 10) }; }
const trio = (r, ...c) => { const v = c.map(k => parseFloat(r[k])); return v.every(x => x > 1) ? v : null; };
function loadFootballData(text, divHint) {
  const out = {};
  for (const r of parseCSV(text)) {
    const home = r.HomeTeam || r.Home, away = r.AwayTeam || r.Away, dt = parseDate(r.Date), hg = parseInt(r.FTHG ?? r.HG), ag = parseInt(r.FTAG ?? r.AG);
    if (!dt || isNaN(hg) || isNaN(ag) || !home || !away) continue;
    const div = r.Div || divHint || 'XX'; const L = out[div] = out[div] || { matches: [], odds: {} };
    const iv = k => { const v = parseInt(r[k]); return isNaN(v) ? null : v; };
    const m = { d: dt.d, t: dt.t, h: home, a: away, hg, ag, hc: iv('HC'), ac: iv('AC'), hy: iv('HY'), ay: iv('AY') }; L.matches.push(m);
    const taken = trio(r, 'B365H', 'B365D', 'B365A') || trio(r, 'AvgH', 'AvgD', 'AvgA'), closing = trio(r, 'PSCH', 'PSCD', 'PSCA') || trio(r, 'AvgCH', 'AvgCD', 'AvgCA') || trio(r, 'PH', 'PD', 'PA') || taken;
    if (taken || closing) L.odds[`${m.d}|${m.h}|${m.a}`] = { taken, closing };
  }
  return out;
}

/* ---------- The Odds API ---------- */
function parseEvents(payload) {
  return payload.map(ev => {
    const e = { id: ev.id, kickoff: Date.parse(ev.commence_time), home: ev.home_team, away: ev.away_team, quotes: {} };
    const add = (k, q) => (e.quotes[k] = e.quotes[k] || []).push(q);
    for (const bk of ev.bookmakers || []) { const at = Date.parse(bk.last_update);
      for (const mk of bk.markets || []) {
        if (mk.key === 'h2h') { const pr = {}; mk.outcomes.forEach(o => pr[o.name] = o.price); const names = [ev.home_team, 'Draw', ev.away_team]; if (!names.every(n => n in pr)) continue; const full = names.map(n => pr[n]); ['home', 'draw', 'away'].forEach((k, i) => add(k, { book: bk.title, odds: full[i], at, full, idx: i })); }
        else if (mk.key === 'totals') { const by = {}; mk.outcomes.forEach(o => (by[o.point] = by[o.point] || {})[o.name] = o.price);
          for (const [pt, d] of Object.entries(by)) { const l = parseFloat(pt); if (d.Over && d.Under && MARKET_LABELS['over_' + l]) { const full = [d.Over, d.Under]; add('over_' + l, { book: bk.title, odds: d.Over, at, full, idx: 0 }); add('under_' + l, { book: bk.title, odds: d.Under, at, full, idx: 1 }); } } }
      } }
    return e; });
}

/* ---------- track record (append-only) ---------- */
function wonByKey(key, hg, ag) {
  if (key === 'home') return hg > ag; if (key === 'draw') return hg === ag; if (key === 'away') return hg < ag;
  if (key === 'btts_yes') return hg > 0 && ag > 0; if (key === 'btts_no') return !(hg > 0 && ag > 0);
  const [k, l] = key.split('_'); return k === 'over' ? hg + ag > +l : hg + ag < +l;
}
class Store {
  constructor(storage) { this.s = storage; }
  _get(k, d) { try { return JSON.parse(this.s.getItem(k)) ?? d; } catch (e) { return d; } }
  _set(k, v) { this.s.setItem(k, JSON.stringify(v)); }
  preds() { return this._get('atlas_preds_v1', []); }
  outcomes() { return this._get('atlas_outcomes_v1', {}); }
  add(p) { const all = this.preds(), id = `${p.runDate}|${p.league || ''}|${p.home}|${p.away}|${p.key}`; if (all.some(x => x.id === id)) return false; all.push(Object.assign({ id, createdAt: new Date().toISOString(), kind: 'real' }, p)); this._set('atlas_preds_v1', all); return true; }
  settle(results) {
    const outs = this.outcomes(); let n = 0;
    for (const p of this.preds()) { if (outs[p.id]) continue;
      for (const r of results) if (r.h === p.home && r.a === p.away && Math.abs(r.t - p.matchT) <= 1) { const won = wonByKey(p.key, r.hg, r.ag); outs[p.id] = { won, profit: won ? p.odds - 1 : -1, hg: r.hg, ag: r.ag, at: new Date().toISOString() }; n++; break; } }
    this._set('atlas_outcomes_v1', outs); return n;
  }
  performance(recOnly = true) {
    const outs = this.outcomes(), all = this.preds().filter(p => p.kind === 'real');
    const rows = all.filter(p => (!recOnly || p.recommended) && outs[p.id]).map(p => Object.assign({}, p, outs[p.id]));
    const base = { saved: all.length, settled: rows.length }; if (!rows.length) return base;
    const wins = rows.filter(r => r.won).length, profit = sum(rows.map(r => r.profit)); let acc = 0;
    const curve = rows.sort((a, b) => a.createdAt < b.createdAt ? -1 : 1).map(r => acc += r.profit);
    return Object.assign(base, { wins, losses: rows.length - wins, hit: wins / rows.length, profit, yield: profit / rows.length, brier: sum(rows.map(r => (r.modelProb - (r.won ? 1 : 0)) ** 2)) / rows.length, curve, rows });
  }
}

/* ---------- bankroll virtual ---------- */
function simulateBankroll(bets, o = {}) {
  const { strategy = 'flat', initial = 1000, flat = 10, pct = .01, kellyMult = .25, maxPct = .05 } = o; let cap = initial; const curve = [cap]; let staked = 0;
  for (const b of bets) { if (cap <= 0) break;
    let s = strategy === 'flat' ? flat : strategy === 'percent' ? cap * pct : cap * kelly(b.p, b.odds, kellyMult);
    s = Math.min(s, cap * maxPct, cap); if (s <= 0) { curve.push(cap); continue; } staked += s; cap += b.won ? s * (b.odds - 1) : -s; curve.push(cap); }
  return { strategy, initial, final: cap, profit: cap - initial, staked, yield: staked ? (cap - initial) / staked : 0, maxDD: Math.min(...curve) > 0 ? maxDrawdown(curve) : 1, curve };
}

return { implied, ev, fairOdds, minOdds, overround, removeMargin, kelly, scoreMatrix, marketProbs, MARKET_LABELS, LINES, lbfgs, DixonColes, Elo, Baseline, InsufficientData,
  outcome, logLoss, brier, ece, clv, maxDrawdown, walkForward, evaluateVsMarket, simulate, wilson, qualityScore, probSd, evaluate, analyzeFixture, rankOpps, narrative, DEFAULT_CFG,
  QUALITY_DEFAULTS, normName, matchTeam, LEAGUES, ODDS_KEYS, KEY_TO_DIV, FD_NEW, parseCSV, loadFootballData, parseEvents, Store, wonByKey, simulateBankroll, mulberry32 };
})();
if (typeof module !== 'undefined') module.exports = ATLAS;
