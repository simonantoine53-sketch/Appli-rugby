/* Vitesse (base de test) : photos absentes des listes, réponse affichée tout de suite puis remise si l'envoi échoue,
   réseau bloqué : l'agenda s'affiche avec la dernière copie au lieu d'attendre sans fin. */
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';

(async () => {
  console.log(`== ${view} ==`);
  const page = await t.open(view);
  let mode = 'ok'; const urls = [];
  await page.context().route(/supabase\.co/, async r => {
    urls.push(r.request().url());
    if (mode === 'bloque') return;                                            // la requête ne répond jamais
    if (mode === 'refus' && /event_responses/.test(r.request().url()) && r.request().method() !== 'GET') { await new Promise(x => setTimeout(x, 700)); return r.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"refus de test"}' }); }
    r.continue().catch(() => {});
  });
  await t.login(page, 'joueur4@exemple.test');
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 20000 });
  await t.go(page, '#/agenda'); await page.waitForSelector('.ev-card .rsvp-btn'); await page.waitForTimeout(1500);
  await page.reload(); await page.waitForSelector('.ev-card .rsvp-btn'); await page.waitForTimeout(2500);
  t.check(!urls.some(u => /team_members.*avatar/.test(u)), 'liste de l’agenda : les photos ne sont pas téléchargées');
  t.check(!urls.some(u => /drawings\?select=[^&]*data/.test(u) && /visibility=eq\.team/.test(u)), 'accueil : le contenu des dessins n’est pas téléchargé');

  mode = 'refus';
  const r = await page.evaluate(async () => {
    const row = document.querySelector('.ev-card .rsvp'), state = () => [...row.querySelectorAll('.rsvp-btn')].map(b => b.getAttribute('aria-pressed')).join();
    const before = state(), b = [...row.querySelectorAll('.rsvp-btn')].find(x => x.getAttribute('aria-pressed') !== 'true');
    b.click(); const now = b.getAttribute('aria-pressed'); await new Promise(x => setTimeout(x, 2500));
    return { before, now, after: state() };
  });
  t.check(r.now === 'true', 'réponse affichée dès l’appui');
  t.check(r.before === r.after, 'envoi refusé : l’ancienne réponse revient');

  mode = 'bloque';
  page.reload({ waitUntil: 'commit' }).catch(() => {}); await page.waitForTimeout(500);
  t.check(await page.waitForSelector('.ev-card', { timeout: 15000 }).then(() => true, () => false), 'réseau bloqué : l’agenda s’affiche avec la dernière copie');
  t.check(await page.waitForSelector('#offline-banner', { timeout: 5000 }).then(() => true, () => false), 'réseau bloqué : le bandeau le signale');
  await t.shot(page, `${view}-reseau-bloque`);
  await t.done();
})();
