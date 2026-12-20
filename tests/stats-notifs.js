/* Tableau de bord super-admin (base de test) : carte « Pas de notifications » par club, bouton « Voir qui », « Copier les noms »,
   « Relancer » ; le joueur relancé voit la fenêtre « Active les notifications » à sa prochaine ouverture, une seule fois.
   Un compte qui n'est pas super-admin ne peut ni lire la liste ni relancer.
   La relance touche tous les comptes de RC Test : après ce test, remettre la base à zéro (select public.test_seed();). */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const cardText = pg => pg.$$eval('.admin-card', cs => (cs.find(c => /Pas de notifications/.test(c.innerText)) || {}).innerText || '');
const toCard = pg => pg.evaluate(() => { const c = [...document.querySelectorAll('.admin-card')].find(x => /Pas de notifications/.test(x.innerText)); if (c) c.scrollIntoView(); });

(async () => {
  console.log(`== ${view} ==`);
  const s = await t.open(view);
  await s.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await t.login(s, 'super@exemple.test');
  await t.go(s, '#/admin'); await s.waitForTimeout(5000);
  let txt = await cardText(s);
  t.check(/RC Test/.test(txt) && /sans notifications/.test(txt), 'carte « Pas de notifications » avec le club RC Test');
  t.check(!/aucune visite|dernière visite/.test(txt), 'liste repliée au départ');
  t.check(!/RC Démo/.test(txt), 'club démo exclu');
  await toCard(s); await s.waitForTimeout(400);
  await t.shot(s, `${view}-stats-notifs-1-replie`);

  await s.click('.admin-card button:has-text("Voir qui")'); await s.waitForTimeout(400);
  txt = await cardText(s);
  t.check(/dernière visite le |aucune visite/.test(txt) && /Séniors/.test(txt) && /parent : /.test(txt), '« Voir qui » : liste avec équipe, dernière visite et parent');
  t.check(/Julien Moreau/.test(txt), 'le joueur de test est dans la liste');

  await s.click('.admin-card button:has-text("Copier les noms")'); await s.waitForTimeout(600);
  const clip = await s.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  t.check(/Julien Moreau/.test(clip) && clip.split('\n').length > 5, '« Copier les noms » : un nom par ligne');

  await s.click('.admin-card button:has-text("Relancer")'); await s.waitForTimeout(400);
  t.check(/Relancer RC Test/.test(await s.textContent('#dialog-title')), 'confirmation avant la relance');
  await s.click('.dialog-ok'); await s.waitForTimeout(4000);
  await s.click('.admin-card button:has-text("Voir qui")'); await s.waitForTimeout(400);
  txt = await cardText(s);
  t.check(/relancé le /.test(txt), 'liste : « relancé le … »');
  await toCard(s); await s.waitForTimeout(400);
  await t.shot(s, `${view}-stats-notifs-2-relance`);
  t.check(!(await s.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'pas de défilement horizontal');

  // Le joueur relancé : fenêtre à l'ouverture de l'agenda, puis plus jamais pour cette relance
  const p = await t.open(view);
  await p.addInitScript(() => { try { Object.keys(localStorage).filter(k => k.startsWith('push-asked-')).forEach(k => localStorage.removeItem(k)); } catch (e) {} });
  await t.login(p, 'joueur@exemple.test');
  await t.go(p, '#/agenda');
  const shown = await p.waitForFunction(() => { const d = document.querySelector('#dialog-title'); return d && d.offsetParent && /Active les notifications/.test(d.textContent); }, null, { timeout: 15000 }).then(() => true, () => false);
  t.check(shown, 'joueur relancé : fenêtre « Active les notifications »');
  const body = await p.evaluate(() => (document.querySelector('.dialog-actions') || document.body).parentElement.innerText);
  t.check(/Tu n’as pas activé les notifications/.test(body), 'texte au tutoiement');
  await t.shot(p, `${view}-stats-notifs-3-fenetre`);
  await p.click('.dialog-cancel'); await p.waitForTimeout(1500);
  const seen = await p.evaluate(async () => { const A = window.RugbyAccount; const r = await A.sb.from('push_nudges').select('seen_at').eq('user_id', A.authUser().id).maybeSingle(); return r.data && r.data.seen_at; });
  t.check(!!seen, 'fenêtre notée comme vue');
  const refused = await p.evaluate(async () => { const r = await window.RugbyAccount.sb.rpc('admin_push_nudge', { p_users: [window.RugbyAccount.authUser().id] }); return r.error ? r.error.message : 'ok'; });
  t.check(/super-admin/.test(refused), 'relance refusée pour un compte non super-admin');
  const refused2 = await p.evaluate(async () => { const r = await window.RugbyAccount.sb.rpc('admin_push_missing'); return r.error ? r.error.message : 'ok'; });
  t.check(/super-admin/.test(refused2), 'liste refusée pour un compte non super-admin');
  await t.done();
})();
