/* Covoiturage d'un déplacement (base de test) : proposer sa voiture, prendre une place, voiture complète, retirer. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const AWAY = '30000000-0000-4000-8000-000000000006', HOME = '30000000-0000-4000-8000-000000000002';
const has = (page, sel, ms) => page.waitForSelector(sel, { timeout: ms || 15000 }).then(() => true, () => false);

(async () => {
  console.log(`== ${view} ==`);
  const [leo, kev, mat] = [await t.open(view), await t.open(view), await t.open(view)];
  await t.login(leo, 'joueur@exemple.test'); await t.login(kev, 'joueur2@exemple.test'); await t.login(mat, 'joueur3@exemple.test');
  await t.go(leo, '#/agenda/' + AWAY);
  t.check(await has(leo, '.rides'), 'déplacement : bloc covoiturage');
  await leo.click('.rides button:has-text("Proposer ma voiture")');
  await leo.fill('.ride-form [name=from]', 'Parking <i>du stade</i>'); await leo.fill('.ride-form [name=at]', '12:30'); await leo.selectOption('.ride-form [name=seats]', '1');
  await leo.click('.ride-form [type=submit]');
  t.check(await has(leo, '.ride') && /12h30 · Parking <i>du stade<\/i>/.test(await leo.textContent('.ride')), 'voiture proposée (heure et lieu, sans HTML)');
  await t.go(kev, '#/agenda/' + AWAY);
  await has(kev, '.ride'); await kev.click('.ride button:has-text("Prendre une place")');
  t.check(await has(kev, '.ride-free.full') && await has(kev, '.ride button:has-text("Libérer ma place")'), 'passager : place réservée, voiture complète');
  await t.shot(kev, `${view}-covoiturage`);
  await t.go(mat, '#/agenda/' + AWAY);
  t.check(await has(mat, '.ride-free.full') && !await mat.$('.ride button:has-text("Prendre une place")'), 'voiture complète : plus de place à prendre');
  await t.go(leo, '#/agenda'); await t.go(leo, '#/agenda/' + AWAY); await has(leo, '.ride-chip');
  await leo.click('.ride button:has-text("Ne plus proposer")'); await leo.click('.dialog-modal .dialog-ok');
  t.check(await leo.waitForFunction(() => /Personne ne propose/.test(document.body.textContent), null, { timeout: 15000 }).then(() => true, () => false), 'conducteur : voiture retirée après confirmation');
  t.check(await leo.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'rien ne déborde en largeur');
  await t.go(leo, '#/agenda/' + HOME); await leo.waitForTimeout(1500);
  t.check(!await leo.$('.rides'), 'match à domicile : pas de covoiturage');
  await t.done();
})();
