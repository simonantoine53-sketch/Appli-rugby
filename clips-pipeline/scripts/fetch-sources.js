#!/usr/bin/env node
/* Récupère les sources à traiter, enlève les doublons et celles déjà vues, en garde 5 au plus.
   Entrées (toutes facultatives) :
     - sources/inbox.txt : une URL par ligne, « # » pour commenter ; options après l'URL : « | rights=owner | title=… »
     - sources/feeds.json : ["https://www.youtube.com/feeds/videos.xml?channel_id=…", …] (flux RSS/Atom)
   Transcription : sources/transcripts/<id>.txt (ou .vtt/.srt) si elle existe, sinon transcript: null.
   Sortie : JSON sur la sortie standard. Options : --max N, --inbox chemin. */
const fs = require('fs');
const path = require('path');
const { ROOT, normalizeUrl, idFor, isSeen, readJson } = require('./state');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const MAX = Math.min(5, Number(opt('--max', 5)) || 5);   // règle : 5 clips max par exécution
const INBOX = path.resolve(ROOT, opt('--inbox', 'sources/inbox.txt'));
const FEEDS = path.join(ROOT, 'sources', 'feeds.json');
const TRANSCRIPTS = path.join(ROOT, 'sources', 'transcripts');

function fromInbox() {
  if (!fs.existsSync(INBOX)) return [];
  return fs.readFileSync(INBOX, 'utf8').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(line => {
    const [url, ...parts] = line.split('|').map(s => s.trim());
    const meta = Object.fromEntries(parts.map(p => p.split('=')).map(([k, ...v]) => [k.trim(), v.join('=').trim()]));
    return { url, origin: 'inbox', ...meta };
  });
}

async function fromFeeds() {
  const feeds = readJson(FEEDS, []);
  const out = [];
  for (const feed of feeds) {
    try {
      const xml = await (await fetch(feed, { signal: AbortSignal.timeout(15000) })).text();
      for (const entry of xml.split(/<entry|<item/).slice(1)) {
        const link = (entry.match(/<link[^>]*href="([^"]+)"/) || entry.match(/<link>([^<]+)<\/link>/) || [])[1];
        const title = (entry.match(/<title[^>]*>(?:<!\[CDATA\[)?([^<\]]+)/) || [])[1];
        const published = (entry.match(/<(?:published|pubDate)>([^<]+)</) || [])[1];
        if (link) out.push({ url: link, title, published, origin: feed });
      }
    } catch (e) { console.error(`flux ignoré (${feed}) : ${e.message}`); }
  }
  return out;
}

function transcriptFor(id) {
  for (const ext of ['txt', 'vtt', 'srt']) {
    const f = path.join(TRANSCRIPTS, `${id}.${ext}`);
    if (fs.existsSync(f)) return { file: path.relative(ROOT, f), text: fs.readFileSync(f, 'utf8') };
  }
  return null;
}

(async () => {
  const candidates = [...fromInbox(), ...await fromFeeds()];
  const keys = new Set();
  const skipped = { seen: 0, duplicate: 0, invalid: 0 };
  const sources = [];
  for (const c of candidates) {
    if (!/^https?:\/\//.test(c.url || '')) { skipped.invalid++; continue; }
    const key = normalizeUrl(c.url);
    if (keys.has(key)) { skipped.duplicate++; continue; }
    keys.add(key);
    if (isSeen(c.url)) { skipped.seen++; continue; }
    if (sources.length >= MAX) continue;
    const id = idFor(c.url);
    sources.push({ id, url: key, title: c.title || null, rights: c.rights || 'unknown', origin: c.origin, published: c.published || null, transcript: transcriptFor(id) });
  }
  console.log(JSON.stringify({ count: sources.length, max: MAX, skipped, sources }, null, 2));
})();
