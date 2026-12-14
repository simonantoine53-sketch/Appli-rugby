#!/usr/bin/env node
/* Lance le rendu d'un clip validé.
   usage : node scripts/render-clip.js <id>   (ou un fichier JSON contenant "id")
   Garde-fou : refuse si le dernier verdict de coherence-judge dans state/runs/<id>.json n'est pas APPROVED.
   Fournisseur (CLIP_RENDER_PROVIDER) :
     dry-run (défaut) : écrit la demande de rendu dans state/renders/<id>.json, rien n'est envoyé ;
     webhook          : POST JSON vers CLIP_RENDER_WEBHOOK_URL (scénario Make/Zapier/n8n qui appelle Clippy ou ContentReel),
                        la réponse JSON attendue contient au moins { "render_url" } ou { "job_id" }. */
const fs = require('fs');
const path = require('path');
const { STATE, getRun, logStep, lastStep, readJson, writeJson } = require('./state');

const arg = process.argv[2];
if (!arg) { console.error('usage : render-clip.js <id | fichier.json>'); process.exit(1); }
const id = fs.existsSync(arg) ? readJson(arg, {}).id : arg;
const run = getRun(id);
const fail = msg => { console.error(`✗ ${id} : ${msg}`); if (run) logStep(id, 'render', { status: 'RENDER_BLOCKED', error: msg }); process.exit(2); };

if (!run) fail('aucun log dans state/runs/');
const judge = lastStep(run, 'coherence-judge');
if (!judge || judge.data.verdict !== 'APPROVED') fail('pas de verdict APPROVED de coherence-judge');
const script = lastStep(run, 'script-writer');
if (!script) fail('aucun script');
const source = lastStep(run, 'source-checker');
const channel = readJson(path.join(__dirname, '..', 'config', 'channel.json'), {});

const request = {
  id,
  source_url: run.source_url || (source && source.data.url),
  moments: script.data.timecodes || (source && source.data.moments) || [],
  script: script.data,
  format: channel.format || '9:16',
  language: channel.language || 'fr',
  alignment_score: judge.data.alignment_score,
};

(async () => {
  const provider = process.env.CLIP_RENDER_PROVIDER || 'dry-run';
  let result;
  if (provider === 'webhook') {
    const url = process.env.CLIP_RENDER_WEBHOOK_URL;
    if (!url) fail('CLIP_RENDER_WEBHOOK_URL manquant');
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(60000) });
      const body = await res.text();
      if (!res.ok) fail(`webhook ${res.status} : ${body.slice(0, 300)}`);
      let data; try { data = JSON.parse(body); } catch { data = { raw: body.slice(0, 500) }; }
      result = { status: 'RENDERED', provider, ...data };
    } catch (e) { fail(`webhook injoignable : ${e.message}`); }
  } else {
    const file = path.join(STATE, 'renders', `${id}.json`);
    writeJson(file, request);
    result = { status: 'RENDERED', provider: 'dry-run', render_url: null, request_file: path.relative(path.join(STATE, '..'), file) };
  }
  logStep(id, 'render', result);
  console.log(JSON.stringify(result, null, 2));
})();
