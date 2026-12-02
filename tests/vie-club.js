/* Vie du club et profession (base de test, club RC Test).
   - Bureau (présidente) : Agenda › Le club, ajoute une soirée du club ce samedi ; modifier, supprimer.
   - Joueur des Séniors : voit le programme du club (soirée + autres équipes), pas le bouton du bureau,
     la soirée dans l'agenda de son équipe et la carte « Ce week-end au club » sur l'accueil.
   - Profession : le joueur la renseigne ; le coach la voit, un autre joueur non.
   L'événement de test est supprimé à la fin. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const TITLE = 'Soirée du club test ' + Date.now().toString().slice(-4);
const JOB = 'Infirmier de nuit';

(async () => {
  console.log(`== ${view} ==`);
  const pickTeam = (p, name) => p.evaluate(n => { const A = window.RugbyAccount, x = A.teams().find(t => t.name === n && !t.who); if (x) A.selectTeam(A.teamKey(x)); }, name);
  const clubTab = async p => { await t.go(p, '#/agenda'); await p.waitForTimeout(1500); await p.click('.tabs .tab:has-text("Le club")'); await p.waitForTimeout(2500); };

  // 1. Bureau : nouvel événement du club, samedi qui vient à 20h
  const pres = await t.open(view);
  await t.login(pres, 'presidente@exemple.test');
  await pickTeam(pres, 'Séniors');
  await clubTab(pres);
  t.check(await pres.isVisible('.club-program'), 'Agenda : onglet « Le club »');
  await pres.click('button:has-text("+ Événement du club")');
  await pres.waitForSelector('#modal-club-event:not(.hidden)');
  const sat = await pres.evaluate(() => { const d = window.RugbyClub.weekend().from; d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await pres.fill('#ce-title', TITLE);
  await pres.fill('#ce-date', sat);
  await pres.fill('#ce-time', '20:00');
  await pres.fill('#ce-end', '01:00');
  await pres.fill('#ce-location', 'Club-house');
  await pres.fill('#ce-notes', 'Repas 15 €, inscriptions : https://exemple.test/soiree');
  await pres.click('#ce-submit');
  await pres.waitForTimeout(2500);
  const program = await pres.$eval('.club-program', e => e.innerText).catch(() => '');
  t.check(program.includes(TITLE) && /Ce week-end au club/.test(program), 'bureau : la soirée apparaît dans « Ce week-end au club »');
  t.check(program.includes('20h00 – 1h00'), 'horaires de début et de fin (fin après minuit)');
  t.check(await pres.isVisible(`.ev-card.is-club:has-text("${TITLE}") .ev-notes a[href="https://exemple.test/soiree"]`), 'lien cliquable dans les infos');
  await pres.evaluate(t => { const c = [...document.querySelectorAll('.ev-card.is-club')].find(x => x.innerText.includes(t)); if (c) c.scrollIntoView({ block: 'center' }); }, TITLE);
  await t.shot(pres, `${view}-club-1-bureau`);

  // 2. Joueur des Séniors : programme du club, sans bouton du bureau
  const pl = await t.open(view);
  await t.login(pl, 'joueur@exemple.test');
  await clubTab(pl);
  const prog2 = await pl.$eval('.club-program', e => e.innerText).catch(() => '');
  t.check(prog2.includes(TITLE), 'joueur : voit la soirée dans le programme du club');
  t.check(!(await pl.isVisible('button:has-text("+ Événement du club")')), 'joueur : pas de bouton « Événement du club »');
  t.check(!(await pl.isVisible('.ev-card.is-club button:has-text("Supprimer")')), 'joueur : ne peut ni modifier ni supprimer');
  await t.shot(pl, `${view}-club-2-joueur-programme`);
  await pl.click('.tabs .tab:has-text("À venir")'); await pl.waitForTimeout(2500);
  t.check(await pl.isVisible(`.agenda-list .ev-card.is-club:has-text("${TITLE}")`), 'joueur : la soirée apparaît aussi dans l’agenda de son équipe');
  await t.go(pl, '#/'); await pl.waitForTimeout(3500);
  const home = await pl.$eval('.club-home', e => e.innerText).catch(() => '');
  t.check(/Ce week-end au club/i.test(home) && home.includes(TITLE), 'accueil : carte « Ce week-end au club »');
  await pl.evaluate(() => { const c = document.querySelector('.club-home'); if (c) c.scrollIntoView({ block: 'center' }); });
  await t.shot(pl, `${view}-club-3-accueil`);
  await pl.click('.club-home .club-more'); await pl.waitForTimeout(2500);
  t.check(await pl.isVisible('.club-program'), 'accueil → « Voir le programme du club » ouvre Agenda › Le club');

  // 3. Profession : le joueur la renseigne
  await pl.evaluate(() => window.RugbyProfile.openProfile());
  await pl.waitForSelector('label:has-text("Profession") input', { timeout: 10000 });
  await pl.fill('label:has-text("Profession") input', JOB);
  await pl.click('button:has-text("Enregistrer mon profil")');
  await pl.waitForTimeout(2000);
  const playerId = await pl.evaluate(() => window.RugbyAccount.user().id);

  const coach = await t.open(view);
  await t.login(coach, 'coach@exemple.test');
  await coach.evaluate(id => window.RugbyProfile.viewMember(id, 'player'), playerId);
  await coach.waitForTimeout(2500);
  const seen = await coach.$eval('#member-body', e => e.innerText).catch(() => '');
  t.check(seen.includes('Profession') && seen.includes(JOB), 'coach : voit la profession dans les infos privées');
  await t.shot(coach, `${view}-club-4-profession-coach`);
  const other = await t.open(view);
  await t.login(other, 'joueur2@exemple.test');
  await other.evaluate(id => window.RugbyProfile.viewMember(id, 'player'), playerId);
  await other.waitForTimeout(2500);
  const seen2 = await other.$eval('#member-body', e => e.innerText).catch(() => '');
  t.check(seen2.length > 0 && !seen2.includes(JOB), 'autre joueur : ne voit pas la profession');

  // 4. Bureau : modifier puis supprimer
  await clubTab(pres);
  const card = pres.locator(`.ev-card.is-club:has-text("${TITLE}")`).first();
  await card.locator('button:has-text("Modifier")').click();
  await pres.waitForSelector('#modal-club-event:not(.hidden)');
  await pres.fill('#ce-location', 'Club-house du stade');
  await pres.click('#ce-submit'); await pres.waitForTimeout(2500);
  t.check((await pres.$eval('.club-program', e => e.innerText)).includes('Club-house du stade'), 'bureau : événement modifié');
  await pres.locator(`.ev-card.is-club:has-text("${TITLE}") button:has-text("Supprimer")`).first().click();
  await pres.click('.dialog-modal .dialog-ok'); await pres.waitForTimeout(2500);
  t.check(!(await pres.$eval('.club-program', e => e.innerText)).includes(TITLE), 'bureau : événement supprimé');
  await t.done();
})();
