'use strict';
/* ATLAS AI · proceso diario de pronósticos. Sin claves ni créditos: solo ficheros gratuitos de football-data.co.uk.
   Descarga calendario e historiales, valida el modelo, analiza, guarda el historial y genera docs/index.html. Uso: node build_picks.js */
const fs = require('fs'), path = require('path');
global.ATLAS = require('./core.js'); const A = ATLAS, P = require('./pk.js');
const CFG = { horizonH: 48, seasons: 3, minHistory: 150, btMinMatches: 350, btMaxAgeDays: 14, minP: .70, topPerMatch: 3, minGames: 10 };

function fileStorage(dir) {
  return { getItem: k => { try { return fs.readFileSync(path.join(dir, k + '.json'), 'utf8'); } catch (e) { return null; } },
    setItem: (k, v) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, k + '.json'), JSON.stringify(JSON.parse(v), null, 1)); } };
}
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };

async function run(deps) {
  const log = deps.log || console.log, nowMs = deps.nowMs ?? Date.now(), stateDir = deps.stateDir || 'state', outDir = deps.outDir || 'docs', cfg = Object.assign({}, CFG, deps.options || {}), sleep = deps.sleep || (async () => {});
  const tracker = new P.Tracker(fileStorage(stateDir)), btFile = path.join(stateDir, 'backtest.json'), bt = readJson(btFile, {}), runDate = new Date(nowMs).toISOString().slice(0, 10), errors = [];

  /* 1. calendario */
  let fixtures = []; try { fixtures = P.parseFixtureList(await deps.fetchText('https://www.football-data.co.uk/fixtures.csv')); } catch (e) { errors.push({ where: 'calendario', msg: e.message }); }
  const upcoming = fixtures.filter(f => f.kickoff > nowMs && f.kickoff <= nowMs + cfg.horizonH * 36e5);
  const pending = new Set(tracker.preds().filter(p => !tracker.outcomes()[p.id]).map(p => p.div)), need = [...new Set([...upcoming.map(f => f.div), ...pending])];
  log(`Calendario: ${fixtures.length} partidos, ${upcoming.length} en ${cfg.horizonH} h, ligas: ${[...new Set(upcoming.map(f => f.div))].join(',') || 'ninguna'}`);

  /* 2. historiales (solo de las ligas necesarias) */
  const hist = {};
  for (const div of need) {
    const have = new Set(), ms = hist[div] = [];
    for (const s of P.seasonCodes(nowMs, cfg.seasons)) { let txt = null; try { txt = await deps.fetchText(P.seasonUrl(s, div)); } catch (e) { /* temporada sin fichero: normal */ } await sleep(300);
      if (!txt || txt.length < 300) continue; const L = A.loadFootballData(txt)[div]; if (!L) continue; for (const m of L.matches) { const k = `${m.t}|${m.h}|${m.a}`; if (!have.has(k)) { have.add(k); ms.push(m); } } }
    ms.sort((a, b) => a.t - b.t); if (!ms.length) errors.push({ where: div, msg: 'no se pudieron descargar resultados' });
  }
  log('Historial: ' + Object.entries(hist).map(([d, m]) => `${d}=${m.length}`).join(' '));

  /* 3. liquidar pendientes */
  const results = Object.values(hist).flat(), settled = tracker.settle(results); if (settled) log(`Liquidados ${settled} pronósticos.`);

  /* 4. validación del modelo (como máximo cada N días por liga) */
  const models = {};
  for (const div of [...new Set(upcoming.map(f => f.div))]) {
    const ms = hist[div] || []; if (ms.length < cfg.minHistory) continue;
    const c = bt[div], stale = !c || (nowMs - c.at) > cfg.btMaxAgeDays * 864e5 || Math.abs(ms.length - c.n) > 60;
    if (stale && ms.length >= cfg.btMinMatches) { try { const r = await P.backtest(ms, { minTrain: 300, stepDays: 45 }); bt[div] = { n: ms.length, at: nowMs, matches: r.matches, rel: r.rel }; log(`Validación ${div}: ${r.matches} partidos`); } catch (e) { errors.push({ where: div, msg: 'validación: ' + e.message }); } }
    try { models[div] = P.fitModels(ms); } catch (e) { errors.push({ where: div, msg: 'modelo: ' + e.message }); }
  }
  fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(btFile, JSON.stringify(bt));
  let rel = P.emptyRel(); Object.values(bt).forEach(b => { rel = P.mergeRel(rel, b.rel); });

  /* 5. análisis */
  const analyses = [];
  for (const f of upcoming) {
    const lname = A.LEAGUES[f.div] || f.div, base = { div: f.div, league: lname, kickoff: f.kickoff, home: f.home, away: f.away }, m = models[f.div], ms = hist[f.div] || [];
    if (!m) { analyses.push(Object.assign(base, { status: 'faltan_datos', reason: `faltan resultados de ${lname}` })); continue; }
    const known = Object.keys(m.dc.teams), h = A.matchTeam(f.home, known), a = A.matchTeam(f.away, known);
    if (!h || !a) { analyses.push(Object.assign(base, { status: 'faltan_datos', reason: `equipo sin historial (${!h ? f.home : f.away})` })); continue; }
    analyses.push(Object.assign(base, { status: 'ok', analysis: P.analyzeMatch(h, a, f.div, m, ms, rel, cfg) }));
  }
  const ok = analyses.filter(x => x.status === 'ok'), top = P.topPicks(ok.map(x => x.analysis), cfg);
  for (const p of top) { const fx = ok.find(x => x.analysis === p.matchRef); tracker.add({ runDate, id: p.id, div: p.div, home: p.home, away: p.away, key: p.key, fam: p.fam, label: p.label, p: p.p, pCons: p.pCons, matchT: Math.floor(fx.kickoff / 864e5), kickoff: fx.kickoff }); }

  /* 6. datos de la web */
  const pf = tracker.performance(), outs = tracker.outcomes();
  const R = { generatedAt: nowMs, runDate, analyses, rel, errors, leagues: Object.keys(bt).map(d => ({ div: d, name: A.LEAGUES[d] || d, matches: (hist[d] || []).length, bt: bt[d].matches })),
    perf: { saved: pf.saved, settled: pf.settled, hits: pf.hits, hitRate: pf.hitRate, expected: pf.expected, byFam: pf.byFam },
    preds: tracker.preds().slice().reverse().slice(0, 300).map(p => Object.assign({}, p, { outcome: outs[p.id] || null })) };
  const tpl = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8'), strip = s => s.replace(/if \(typeof module[^\n]*\n?/, '');
  const [core, pk, ui] = ['core.js', 'pk.js', 'ui_pk.js'].map(f => strip(fs.readFileSync(path.join(__dirname, f), 'utf8'))), json = JSON.stringify({ R }).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), tpl.replace('/*CORE*/', () => core).replace('/*PK*/', () => pk).replace('/*DATA*/', () => 'window.ATLAS_PK=' + json + ';').replace('/*UI*/', () => ui));
  fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
  log(`Web generada: ${ok.length} partidos analizados, ${top.length} pronósticos recomendados.`);
  return R;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const defaultDeps = () => ({ sleep, fetchText: async url => { for (let i = 0; i < 2; i++) { try { const r = await fetch(url, { headers: { 'User-Agent': 'ATLAS-AI/1.0' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); } catch (e) { if (i) throw e; await sleep(1500); } } } });
module.exports = { run, CFG };
if (require.main === module) run(defaultDeps()).catch(e => { console.error('ERROR:', e); process.exit(1); });
