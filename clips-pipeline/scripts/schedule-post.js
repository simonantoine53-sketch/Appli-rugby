#!/usr/bin/env node
/* Met un clip en file d'attente de publication.
   usage : node scripts/schedule-post.js <id> [--at 2026-12-20T18:00:00+01:00]
   Garde-fous : coherence-judge APPROVED, rendu fait, publisher-check READY_FOR_QUEUE.
   Fournisseur (CLIP_SCHEDULE_PROVIDER) : dry-run (défaut, state/queue/<id>.json) ou webhook (CLIP_SCHEDULE_WEBHOOK_URL). */
const path = require('path');
const { STATE, getRun, logStep, lastStep, writeJson } = require('./state');

const args = process.argv.slice(2);
const id = args[0];
const atIdx = args.indexOf('--at');
const run = id && getRun(id);
const fail = msg => { console.error(`✗ ${id} : ${msg}`); if (run) logStep(id, 'schedule', { status: 'QUEUE_BLOCKED', error: msg }); process.exit(2); };

if (!id) { console.error('usage : schedule-post.js <id> [--at date]'); process.exit(1); }
if (!run) fail('aucun log dans state/runs/');
const judge = lastStep(run, 'coherence-judge');
const render = lastStep(run, 'render');
const check = lastStep(run, 'publisher-check');
if (!judge || judge.data.verdict !== 'APPROVED') fail('pas de verdict APPROVED');
if (!render || render.data.status !== 'RENDERED') fail('pas de rendu');
if (!check || check.data.decision !== 'READY_FOR_QUEUE') fail('publisher-check ne dit pas READY_FOR_QUEUE');

const script = lastStep(run, 'script-writer').data;
const item = {
  id,
  scheduled_at: atIdx >= 0 ? args[atIdx + 1] : null,   // null = la plateforme choisit le prochain créneau
  render: render.data,
  title: check.data.title || script.title,
  caption: check.data.caption || script.caption,
  hashtags: check.data.hashtags || script.hashtags || [],
  source_url: run.source_url,
};

(async () => {
  const provider = process.env.CLIP_SCHEDULE_PROVIDER || 'dry-run';
  let result;
  if (provider === 'webhook') {
    const url = process.env.CLIP_SCHEDULE_WEBHOOK_URL;
    if (!url) fail('CLIP_SCHEDULE_WEBHOOK_URL manquant');
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(item), signal: AbortSignal.timeout(30000) });
      if (!res.ok) fail(`webhook ${res.status}`);
      result = { status: 'QUEUED', provider };
    } catch (e) { fail(`webhook injoignable : ${e.message}`); }
  } else {
    const file = path.join(STATE, 'queue', `${id}.json`);
    writeJson(file, item);
    result = { status: 'QUEUED', provider: 'dry-run', queue_file: path.relative(path.join(STATE, '..'), file) };
  }
  logStep(id, 'schedule', result);
  console.log(JSON.stringify(result, null, 2));
})();
