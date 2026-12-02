/* Agenda du club : événement réservé à certains publics (base de test, club RC Test).
   La présidente crée une réunion « Bureau » : ni le joueur, ni le coach, ni le parent ne la voient.
   Elle l'ouvre aux parents : le parent la voit, le joueur toujours pas. L'événement est supprimé à la fin. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const TITLE = 'Réunion bureau test ' + Date.now().toString().slice(-4);

(async () => {
  console.log(`== ${view} ==`);
  const clubTab = async p => { await t.go(p, '#/agenda'); await p.waitForTimeout(1500); await p.click('.tabs .tab:has-text("Le club")'); await p.waitForTimeout(2500); };
  const sees = async p => { await clubTab(p); return (await p.$eval('.club-program', e => e.innerText).catch(() => '')).includes(TITLE); };
  const setAudience = async (p, values) => {
    for (const v of ['bureau', 'staff', 'joueurs', 'parents']) {
      const box = p.locator(`input[name="ce-aud"][value="${v}"]`);
      if ((await box.isChecked()) !== values.includes(v)) await box.locator('xpath=..').click();
    }
  };

  const pres = await t.open(view);
  await t.login(pres, 'presidente@exemple.test');
  await clubTab(pres);
  await pres.click('button:has-text("+ Événement du club")');
  await pres.waitForSelector('#modal-club-event:not(.hidden)');
  t.check(await pres.isChecked('input[name="ce-aud"][value="all"]'), 'par défaut : « Tout le club »');
  await pres.locator('input[name="ce-kind"][value="reunion"]').locator('xpath=..').click();
  await pres.fill('#ce-title', TITLE);
  await pres.fill('#ce-time', '20:30');
  await setAudience(pres, ['bureau']);
  t.check(!(await pres.isChecked('input[name="ce-aud"][value="all"]')), 'cocher « Bureau » décoche « Tout le club »');
  await t.shot(pres, `${view}-club-public-1-formulaire`);
  await pres.click('#ce-submit'); await pres.waitForTimeout(2500);
  const prog = await pres.$eval('.club-program', e => e.innerText).catch(() => '');
  t.check(prog.includes(TITLE) && prog.includes('Visible : bureau'), 'bureau : voit sa réunion, marquée « Visible : bureau »');

  const pl = await t.open(view); await t.login(pl, 'joueur@exemple.test');
  const co = await t.open(view); await t.login(co, 'coach@exemple.test');
  const pa = await t.open(view); await t.login(pa, 'parent@exemple.test');
  t.check(!(await sees(pl)), 'joueur : ne voit pas la réunion du bureau');
  t.check(!(await sees(co)), 'coach : ne voit pas la réunion du bureau');
  t.check(!(await sees(pa)), 'parent : ne voit pas la réunion du bureau');

  // Ouverte aussi aux parents (publics cumulables)
  await clubTab(pres);
  await pres.locator(`.ev-card.is-club:has-text("${TITLE}") button:has-text("Modifier")`).first().click();
  await pres.waitForSelector('#modal-club-event:not(.hidden)');
  await setAudience(pres, ['bureau', 'parents']);
  await pres.click('#ce-submit'); await pres.waitForTimeout(2500);
  t.check((await pres.$eval('.club-program', e => e.innerText)).includes('Visible : bureau, parents'), 'bureau + parents : publics cumulés');
  t.check(await sees(pa), 'parent : la voit maintenant');
  await t.shot(pa, `${view}-club-public-2-parent`);
  t.check(!(await sees(pl)), 'joueur : ne la voit toujours pas');

  // Ménage
  await clubTab(pres);
  await pres.locator(`.ev-card.is-club:has-text("${TITLE}") button:has-text("Supprimer")`).first().click();
  await pres.click('.dialog-modal .dialog-ok'); await pres.waitForTimeout(2000);
  t.check(!(await pres.$eval('.club-program', e => e.innerText)).includes(TITLE), 'événement de test supprimé');
  await t.done();
})();
