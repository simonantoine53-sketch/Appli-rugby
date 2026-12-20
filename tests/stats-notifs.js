/* Tableau de bord super-admin (base de test) : liste « Pas de notifications » par club, avec équipe et dernière visite.
   Un compte qui n'est pas super-admin ne peut pas lire la liste. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';

(async () => {
  console.log(`== ${view} ==`);
  const s = await t.open(view);
  await t.login(s, 'super@exemple.test');
  await t.go(s, '#/admin'); await s.waitForTimeout(5000);
  const txt = await s.$$eval('.admin-card', cs => (cs.find(c => /Pas de notifications/.test(c.innerText)) || {}).innerText || '');
  t.check(/RC Test/.test(txt) && /sans notifications/.test(txt), 'carte « Pas de notifications » avec le club RC Test');
  t.check(/dernière visite le |aucune visite/.test(txt), 'équipe et dernière visite pour chaque personne');
  t.check(/Séniors/.test(txt) && /parent : /.test(txt), 'équipe affichée et parent indiqué pour un jeune');
  t.check(!/RC Démo/.test(txt), 'club démo exclu');
  await s.evaluate(() => { const c = [...document.querySelectorAll('.admin-card')].find(x => /Pas de notifications/.test(x.innerText)); if (c) c.scrollIntoView(); });
  await s.waitForTimeout(500);
  await t.shot(s, `${view}-stats-notifs`);
  const hasScroll = await s.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  t.check(!hasScroll, 'pas de défilement horizontal');

  // Un joueur ne peut pas appeler la fonction
  const p = await t.open(view);
  await t.login(p, 'presidente@exemple.test');
  const err = await p.evaluate(async () => { const r = await window.RugbyAccount.sb.rpc('admin_push_missing'); return r.error ? r.error.message : 'ok'; });
  t.check(/super-admin/.test(err), 'refusé pour un compte non super-admin');
  await t.done();
})();
