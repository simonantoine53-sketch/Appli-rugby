/* Vitesse chez les vrais utilisateurs (base de test) : une mesure anonyme part quand on quitte l'appli (LCP, INP, CLS,
   agenda utilisable), sans identifiant ; rien ne part si la personne s'oppose à la mesure anonyme ;
   le super-admin voit la carte « Vitesse chez les utilisateurs ». */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const hide = pg => pg.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });

(async () => {
  console.log(`== ${view} ==`);
  const p = await t.open(view);
  const sent = [];
  p.on('request', r => { if (/rpc\/count_perf/.test(r.url())) sent.push({ body: JSON.parse(r.postData() || '{}'), auth: r.headers()['authorization'] || '' }); });
  p.on('response', r => { if (/rpc\/count_perf/.test(r.url())) sent.status = r.status(); });
  await t.login(p, 'joueur@exemple.test');
  await p.goto(p.url().split('#')[0] + '#/agenda'); await p.reload();
  await p.waitForSelector('.ev-card, .agenda-empty', { timeout: 20000 }); await p.waitForTimeout(1500);
  await hide(p); await p.waitForTimeout(2000);
  const b = sent[0] && sent[0].body;
  t.check(sent.length === 1, 'une mesure envoyée en quittant l’appli');
  t.check(sent.status === 204 || sent.status === 200, 'mesure acceptée par la base (' + sent.status + ')');
  t.check(b && b.p_lcp > 0 && b.p_ready > 0 && typeof b.p_cls === 'number' && b.p_device === (view === 'telephone' ? 'mobile' : 'desktop'), 'LCP, agenda utilisable, CLS et appareil mesurés');
  t.check(b && Object.keys(b).every(k => ['p_device', 'p_installed', 'p_lcp', 'p_inp', 'p_cls', 'p_ready'].includes(k)) && !sent[0].auth, 'aucun identifiant envoyé');
  await hide(p); await p.waitForTimeout(800);
  t.check(sent.length === 1, 'une seule mesure par ouverture');

  // Opposition à la mesure anonyme : rien ne part
  const q = await t.open(view);
  let none = 0; q.on('request', r => { if (/rpc\/count_perf/.test(r.url())) none++; });
  await q.addInitScript(() => { try { localStorage.setItem('rs-anon-optout', '1'); } catch (e) {} });
  await q.goto(q.url()); await q.waitForTimeout(500);
  await q.evaluate(() => { if (window.RugbyConsent && window.RugbyConsent.setAnon) window.RugbyConsent.setAnon(false); });
  await q.reload(); await q.waitForTimeout(3000);
  const off = await q.evaluate(() => window.RugbyConsent && window.RugbyConsent.anon ? window.RugbyConsent.anon() : null);
  await hide(q); await q.waitForTimeout(1500);
  t.check(off === false && none === 0, 'opposition à la mesure anonyme : rien n’est envoyé');

  // Super-admin : carte
  const s = await t.open(view);
  await t.login(s, 'super@exemple.test');
  await t.go(s, '#/admin'); await s.waitForTimeout(5000);
  const txt = await s.$$eval('.admin-card', cs => (cs.find(c => /Vitesse chez les utilisateurs/.test(c.innerText)) || {}).innerText || '');
  t.check(/ouverture/.test(txt) && /\d s/.test(txt), 'carte « Vitesse chez les utilisateurs » avec les chiffres');
  await s.evaluate(() => { const c = [...document.querySelectorAll('.admin-card')].find(x => /Vitesse chez les utilisateurs/.test(x.innerText)); if (c) c.scrollIntoView(); });
  await s.waitForTimeout(400); await t.shot(s, `${view}-perf-carte`);
  t.check(!(await s.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'pas de défilement horizontal');
  await t.done();
})();
