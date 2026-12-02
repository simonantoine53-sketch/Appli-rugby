/* Événement du club avec « Demander qui sera là » (base de test, club RC Test).
   La présidente crée une soirée avec la case cochée ; un joueur répond Présent, un parent Absent ;
   les compteurs et les noms s'affichent ; sans la case, pas de boutons. L'événement est supprimé à la fin. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const TITLE = 'Soirée présences test ' + Date.now().toString().slice(-4);

(async () => {
  console.log(`== ${view} ==`);
  const clubTab = async p => { await t.go(p, '#/agenda'); await p.waitForTimeout(1500); await p.click('.tabs .tab:has-text("Le club")'); await p.waitForTimeout(3000); };
  const cardOf = p => p.locator(`.club-program .ev-card.is-club:has-text("${TITLE}")`).first();

  const pres = await t.open(view);
  await t.login(pres, 'presidente@exemple.test');
  await clubTab(pres);
  await pres.click('button:has-text("+ Événement du club")');
  await pres.waitForSelector('#modal-club-event:not(.hidden)');
  t.check(!(await pres.isChecked('#ce-rsvp')), 'case « Demander qui sera là » décochée par défaut');
  await pres.fill('#ce-title', TITLE);
  await pres.fill('#ce-time', '20:00');
  await pres.check('#ce-rsvp');
  await pres.click('#ce-submit'); await pres.waitForTimeout(3000);
  t.check(await cardOf(pres).locator('.club-rsvp .rsvp-btn').count() === 3, 'boutons Présent / Peut-être / Absent sur l’événement');

  const pl = await t.open(view); await t.login(pl, 'joueur@exemple.test');
  await clubTab(pl);
  await cardOf(pl).locator('.rsvp-btn.yes').click(); await pl.waitForTimeout(2000);
  t.check(await cardOf(pl).locator('.rsvp-btn.yes[aria-pressed="true"]').count() === 1, 'joueur : répond Présent');
  const pa = await t.open(view); await t.login(pa, 'parent@exemple.test');
  await clubTab(pa);
  await cardOf(pa).locator('.rsvp-btn.no').click(); await pa.waitForTimeout(2000);

  await clubTab(pres);
  const sum = await cardOf(pres).locator('.club-rsvp-who summary').innerText();
  t.check(/1 présent/.test(sum) && /1 absent/.test(sum), `compteurs (${sum.replace(/\s+/g, ' ')})`);
  await cardOf(pres).locator('.club-rsvp-who summary').click();
  const who = await cardOf(pres).locator('.club-rsvp-who').innerText();
  t.check(/Présent :/.test(who) && /Absent :/.test(who) && !/Membre/.test(who), `qui vient : les vrais noms par réponse (${who.replace(/\s+/g, ' ')})`);
  await cardOf(pres).scrollIntoViewIfNeeded();
  await t.shot(pres, `${view}-club-presences`);

  // Le joueur retire sa réponse en touchant à nouveau « Présent »
  await clubTab(pl);
  await cardOf(pl).locator('.rsvp-btn.yes').click(); await pl.waitForTimeout(2000);
  t.check(await cardOf(pl).locator('.rsvp-btn[aria-pressed="true"]').count() === 0, 'réponse retirée en touchant à nouveau');

  // Sans la case : pas de boutons
  await cardOf(pres).locator('button:has-text("Modifier")').click();
  await pres.waitForSelector('#modal-club-event:not(.hidden)');
  t.check(await pres.isChecked('#ce-rsvp'), 'la case reste cochée à la modification');
  await pres.uncheck('#ce-rsvp');
  await pres.click('#ce-submit'); await pres.waitForTimeout(2500);
  t.check(await cardOf(pres).locator('.club-rsvp').count() === 0, 'case décochée : plus de « Tu seras là ? »');

  await cardOf(pres).locator('button:has-text("Supprimer")').click();
  await pres.click('.dialog-modal .dialog-ok'); await pres.waitForTimeout(2000);
  t.check(await cardOf(pres).count() === 0, 'événement de test supprimé');
  await t.done();
})();
