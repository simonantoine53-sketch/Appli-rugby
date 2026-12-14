#!/usr/bin/env node
/* Mémoire du pipeline, sans dépendance.
   Utilisable comme module (require('./state')) ou en ligne de commande :
     node scripts/state.js log <id> <étape> '<json>'   ajoute une étape à state/runs/<id>.json
     node scripts/state.js seen <url> [statut]          marque la source comme traitée
     node scripts/state.js show <id>                     affiche le log d'un clip
     node scripts/state.js id <url>                      identifiant stable d'une URL */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const STATE = path.join(ROOT, 'state');
const SEEN = path.join(STATE, 'seen-sources.json');
const RUNS = path.join(STATE, 'runs');

// Même vidéo = même clé, quels que soient les paramètres de suivi (utm, si, t…)
function normalizeUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return String(raw).trim(); }
  u.hash = '';
  u.hostname = u.hostname.replace(/^(www|m)\./, '');
  if (u.hostname === 'youtu.be') { u.searchParams.set('v', u.pathname.slice(1)); u.pathname = '/watch'; u.hostname = 'youtube.com'; }
  const shorts = u.pathname.match(/^\/shorts\/([\w-]+)/);
  if (u.hostname === 'youtube.com' && shorts) { u.pathname = '/watch'; u.searchParams.set('v', shorts[1]); }
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|si$|t$|feature$|fbclid$|gclid$)/.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return u.toString().replace(/\/$/, '');
}
const idFor = url => crypto.createHash('sha1').update(normalizeUrl(url)).digest('hex').slice(0, 12);

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
const writeJson = (f, data) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n'); };

const loadSeen = () => readJson(SEEN, { sources: {} });
const isSeen = url => Boolean(loadSeen().sources[normalizeUrl(url)]);
function markSeen(url, status = 'DONE') {
  const seen = loadSeen();
  seen.sources[normalizeUrl(url)] = { id: idFor(url), status, at: new Date().toISOString() };
  writeJson(SEEN, seen);
}

const runFile = id => path.join(RUNS, `${id}.json`);
const getRun = id => readJson(runFile(id), null);
function logStep(id, stage, data) {
  const run = getRun(id) || { id, created_at: new Date().toISOString(), steps: [] };
  run.steps.push({ stage, at: new Date().toISOString(), data });
  if (data && data.status) run.status = data.status;
  if (data && data.source_url) run.source_url = data.source_url;
  writeJson(runFile(id), run);
  return run;
}
// Dernière donnée enregistrée pour une étape (ex. 'coherence-judge')
const lastStep = (run, stage) => run && [...run.steps].reverse().find(s => s.stage === stage);

module.exports = { ROOT, STATE, normalizeUrl, idFor, isSeen, markSeen, loadSeen, getRun, logStep, lastStep, readJson, writeJson };

if (require.main === module) {
  const [cmd, a, b, c] = process.argv.slice(2);
  const parse = s => { try { return JSON.parse(s); } catch { return fs.existsSync(s) ? readJson(s, s) : { note: s }; } };
  if (cmd === 'log' && a && b) { logStep(a, b, c ? parse(c) : {}); console.log(`log ${a} ← ${b}`); }
  else if (cmd === 'seen' && a) { markSeen(a, b || 'DONE'); console.log(`vue : ${normalizeUrl(a)} (${b || 'DONE'})`); }
  else if (cmd === 'show' && a) console.log(JSON.stringify(getRun(a), null, 2));
  else if (cmd === 'id' && a) console.log(idFor(a));
  else { console.error('usage : state.js log <id> <étape> <json> | seen <url> [statut] | show <id> | id <url>'); process.exit(1); }
}
