/* Séances d'entraînement (base de test) : le coach prépare une séance pour un entraînement, ajoute une stratégie, la montre à
   l'équipe ; chrono de terrain (pause, suivant, rechargement) ; modification sans réseau ; vue du joueur. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const V = '#hub-seances ';
const has = (page, sel, ms) => page.waitForSelector(sel, { timeout: ms || 15000 }).then(() => true, () => false);
const choose = async (page, text) => { await page.click(`.dialog-modal .dialog-choices button:has-text("${text}")`); await page.waitForTimeout(500); };
const saved = page => page.waitForFunction(() => /Enregistré ✓/.test((document.querySelector('.se-state') || {}).textContent), null, { timeout: 15000 }).then(() => true, () => false);
const fits = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

(async () => {
  console.log(`== ${view} ==`);
  const coach = await t.open(view);
  await t.login(coach, 'coach@exemple.test');
  await t.go(coach, '#/seances');
  t.check(await has(coach, V + 'button:has-text("Préparer")'), 'les prochains entraînements sont proposés');
  await coach.click(V + '.se-event button:has-text("Préparer")');
  await choose(coach, 'Partir d’une séance type');
  t.check(await has(coach, '.se-block') && (await coach.$$('.se-block')).length === 7, 'séance type : 7 exercices');
  const id = (await coach.evaluate(() => location.hash)).split('/')[2];
  t.check(/^\d{1,2}[:h]\d{2}/.test(await coach.$eval('.se-when', e => e.textContent)), 'heures réelles calculées depuis l’entraînement');
  t.check(/présent/.test(await coach.textContent('.se-roster')), 'le nombre de présents est rappelé');
  const minutes = () => coach.$eval('.se-total strong', e => parseInt(e.textContent, 10));
  const before = await minutes();

  // Modifier un exercice : durée, matériel, consignes
  await coach.click('.se-block:nth-child(2) .se-open');
  await coach.click('.se-block.open [aria-label="Plus de minutes"]');
  t.check(await minutes() === before + 5, 'durée totale recalculée (+5 min)');
  await coach.click('.se-block.open button:has-text("+ Matériel")');
  await coach.click('.rs-menu button:has-text("Haies"), .rs-menu [role=menuitem]:has-text("Cerceaux")');
  t.check(/4 cerceaux/.test(await coach.textContent('.se-gear')), 'matériel à sortir mis à jour');
  await coach.fill('.se-block.open textarea', 'Consigne <b>test</b>');
  await coach.click('.se-block.open button:has-text("Terminé")');
  t.check(await coach.$eval('.se-block:nth-child(2) .se-notes', e => e.textContent === 'Consigne <b>test</b>'), 'consigne affichée telle quelle (pas de HTML)');
  const title = await coach.$eval('.se-block:nth-child(1) strong', e => e.textContent);
  await coach.click('.se-block:nth-child(1) .se-move button:nth-child(2)');
  t.check(await coach.$eval('.se-block:nth-child(2) strong', e => e.textContent) === title, 'ordre changé avec les flèches');
  await coach.click('button:has-text("+ Exercice")'); await choose(coach, 'Mêlée au joug');
  t.check((await coach.$$('.se-block')).length === 8, 'exercice ajouté depuis les idées');
  await coach.click('button:has-text("+ Une de mes stratégies")'); await coach.click('.dialog-modal .dialog-choices button');
  t.check(await has(coach, '.se-thumb svg'), 'stratégie du coach ajoutée, avec son schéma');
  await coach.check('.se-share input');
  t.check(await saved(coach), 'enregistrement automatique');
  t.check(await fits(coach), 'rien ne déborde en largeur');
  await coach.evaluate(() => scrollTo(0, 0)); await t.shot(coach, `${view}-seance-1-edition`);

  // Sans réseau : gardé sur l'appareil, envoyé au retour
  await coach.context().setOffline(true);
  await coach.fill('.se-title', 'Séance modifiée au stade');
  t.check(await coach.waitForFunction(() => /gardé sur cet appareil/.test(document.querySelector('.se-state').textContent), null, { timeout: 20000 }).then(() => true, () => false), 'hors ligne : gardé sur l’appareil');
  await coach.context().setOffline(false);
  t.check(await coach.waitForFunction(() => !localStorage.getItem('rugbeo-seance-attente'), null, { timeout: 20000 }).then(() => true, () => false), 'retour du réseau : modification envoyée');

  // Chrono
  await coach.click('button:has-text("Lancer le chrono")');
  t.check(await has(coach, '.chrono') && /^\d+:\d\d$/.test(await coach.textContent('.chrono-time')), 'chrono plein écran');
  await t.shot(coach, `${view}-seance-2-chrono`);
  await coach.click('.chrono-pause'); const frozen = await coach.textContent('.chrono-time'); await coach.waitForTimeout(1600);
  t.check(await coach.textContent('.chrono-time') === frozen, 'pause : le temps ne bouge plus');
  await coach.click('.chrono-pause'); await coach.click('.chrono-go');
  t.check(/^2 \/ 9/.test(await coach.textContent('.chrono-pos')), 'exercice suivant');
  await coach.evaluate(() => { const c = JSON.parse(localStorage.getItem('rugbeo-chrono')); c.end = Date.now() - 65e3; localStorage.setItem('rugbeo-chrono', JSON.stringify(c)); });
  await coach.reload(); await coach.waitForTimeout(2500);
  await t.go(coach, '#/seances');
  t.check(await has(coach, V + 'button:has-text("Reprendre")'), 'page rechargée : le chrono se retrouve');
  await coach.click(V + 'button:has-text("Reprendre")');
  t.check(/^\+1:0\d/.test(await coach.textContent('.chrono-time')) && await coach.$('.chrono.late'), 'temps dépassé affiché');
  await coach.click('.chrono button:has-text("+1 min")');
  t.check(/^(1:00|0:5\d)$/.test(await coach.textContent('.chrono-time')), '+1 min après la fin');
  await coach.click('.chrono button:has-text("Arrêter")'); await coach.click('.dialog-modal .dialog-ok'); await coach.waitForTimeout(500);
  t.check(!await coach.$('.chrono') && !await coach.evaluate(() => localStorage.getItem('rugbeo-chrono')), 'chrono arrêté');

  // Joueur : voit le programme montré, sans pouvoir le changer
  const player = await t.open(view);
  await t.login(player, 'joueur@exemple.test');
  await t.go(player, '#/seances/' + id);
  t.check(await has(player, '.se-block') && /Séance modifiée au stade/.test(await player.textContent(V)), 'joueur : voit la séance montrée');
  t.check(!await player.$(V + 'input, ' + V + '.se-move, ' + V + '.se-add'), 'joueur : ne peut rien modifier');
  await t.shot(player, `${view}-seance-3-joueur`);
  await coach.evaluate(x => { location.hash = '#/seances/' + x; }, id); await has(coach, '.se-share input');
  await coach.uncheck('.se-share input'); await saved(coach);
  await player.reload(); await player.waitForTimeout(2000);
  t.check(await t.waitText(player, 'pas partagée avec l’équipe'), 'séance cachée : le joueur ne la voit plus');

  // Copie puis suppression
  const more = async label => { await coach.click('[aria-label^="Plus d’actions"]'); await coach.click(`.rs-menu >> text=${label}`); await coach.waitForTimeout(900); };
  await more('Dupliquer');
  t.check(/copie/.test(await coach.inputValue('.se-title')), 'séance dupliquée');
  await more('Supprimer la séance'); await coach.click('.dialog-modal .dialog-ok');
  t.check(await has(coach, V + '.page-title') && !/copie/.test(await coach.textContent(V)), 'copie supprimée');
  await t.done();
})();
