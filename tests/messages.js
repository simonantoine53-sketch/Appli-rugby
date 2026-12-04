/* Messages du bureau et des coachs (base de test, club RC Test), plusieurs comptes en parallèle.
   Présidente (bureau) → tout le club, au nom du club, avec image, épinglé, « Bien reçu » ; joueur : accueil, lecture,
   « Bien reçu », réponse privée ; parent : reçoit pour son jeune (vouvoiement) ; joueur 2 ne voit pas la réponse du joueur ;
   présidente : lectures, confirmations, réponse ; coach → deux joueurs choisis, sans réponse ; joueur 3 ne le reçoit pas ;
   la présidente supprime le message du coach. Aucune notification réelle : aucun appareil inscrit sur la base de test.
   Les messages de test sont supprimés à la fin. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const TAG = Date.now().toString().slice(-4);
const T_CLUB = 'Changement de terrain ' + TAG, T_COACH = 'Rdv vestiaire ' + TAG, T_PICK = 'Réunion parents ' + TAG;
const J1 = '10000000-0000-4000-8000-000000000101', J2 = '10000000-0000-4000-8000-000000000102';
// Petite image PNG (carré vert) pour la pièce jointe
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAF0lEQVR4nGNk+M9AEmAiTfmoBhwaGBgYAP4AAx/K0bF2AAAAAElFTkSuQmCC', 'base64');

(async () => {
  console.log(`== ${view} ==`);
  const [pres, coach, j1, j2, j3, parent] = await Promise.all([t.open(view), t.open(view), t.open(view), t.open(view), t.open(view), t.open(view)]);
  await Promise.all([
    t.login(pres, 'presidente@exemple.test'), t.login(coach, 'coach@exemple.test'), t.login(j1, 'joueur@exemple.test'),
    t.login(j2, 'joueur2@exemple.test'), t.login(j3, 'joueur3@exemple.test'), t.login(parent, 'parent@exemple.test')
  ]);
  const openMsgs = async p => { await t.go(p, '#/agenda'); await t.go(p, '#/messages'); await p.waitForTimeout(2500); };
  const rowOf = (p, title) => p.locator(`.msg-row:has-text("${title}")`).first();
  // Appui long (ici : clic droit) sur le message, puis « Supprimer »
  const holdDelete = async p => { await p.click('.msg-card', { button: 'right' }); await p.click('.rs-pop .rs-opt:has-text("Supprimer")'); await p.click('.dialog-modal .dialog-ok'); };

  // 1. Présidente : message au nom du club, à tout le club
  await openMsgs(pres);
  await pres.click('button:has-text("+ Nouveau message")');
  await pres.waitForSelector('#modal-message:not(.hidden) #msg-title');
  await pres.selectOption('#msg-as', 'club');
  await pres.waitForTimeout(800);
  await pres.fill('#msg-title', T_CLUB);
  await pres.fill('#msg-text', 'Samedi on joue au stade annexe.\nPlan : https://exemple.test/plan');
  await pres.setInputFiles('#msg-file', { name: 'plan.png', mimeType: 'image/png', buffer: PNG });
  t.check(await pres.isVisible('.msg-plus') && /plan\.png/.test(await pres.textContent('.msg-attach-info')), 'rédaction : bouton « + » et pièce jointe affichée');
  await pres.check('#msg-pin'); await pres.check('#msg-ack');
  await t.shot(pres, `${view}-messages-1-redaction`);
  await pres.click('#msg-form button[type=submit]');
  t.check(await t.waitText(pres, 'Message envoyé à', 10000), 'bureau : message envoyé (nombre de personnes annoncé)');
  await pres.waitForTimeout(1500);

  // 2. Joueur : accueil (non lu en haut), lecture, image, « Bien reçu », réponse
  await t.go(j1, '#/agenda'); await t.go(j1, '#/'); await j1.waitForTimeout(3500);
  t.check(await j1.isVisible(`.todo-card .todo-row:has-text("${T_CLUB}")`), 'joueur : le message non lu est en haut de « À faire »');
  t.check(await j1.isVisible('[data-tile="messages"] .nav-badge'), 'joueur : pastille sur la tuile Messages');
  await t.shot(j1, `${view}-messages-2-accueil`);
  await j1.click(`.todo-row:has-text("${T_CLUB}") button:has-text("Lire")`);
  await j1.waitForSelector('.msg-card', { timeout: 10000 });
  t.check((await j1.textContent('.msg-from')).includes('Bureau'), 'joueur : « Bureau · RC Test » comme expéditeur');
  t.check(await j1.isVisible('.msg-body a[href="https://exemple.test/plan"]'), 'joueur : lien cliquable');
  t.check(await j1.waitForSelector('.msg-img', { timeout: 10000 }).then(() => true, () => false), 'joueur : image jointe affichée');
  await j1.click('.msg-ack button:has-text("Bien reçu")');
  t.check(await t.waitText(j1, 'Bien reçu, confirmé', 8000), 'joueur : « Bien reçu » confirmé');
  await j1.fill('.msg-reply-form textarea', 'Merci, je préviens les copains');
  await j1.click('.msg-reply-form button[aria-label="Envoyer"]');
  t.check(await t.waitText(j1, 'Réponse envoyée', 8000), 'joueur : réponse privée envoyée');
  await j1.waitForTimeout(1500);
  await t.shot(j1, `${view}-messages-3-lecture`);

  // 3. Parent : reçoit pour son jeune, au vouvoiement
  await openMsgs(parent);
  t.check(await rowOf(parent, T_CLUB).isVisible() && /Pour /.test(await rowOf(parent, T_CLUB).innerText()), 'parent : reçoit le message « Pour » son jeune');
  await rowOf(parent, T_CLUB).click();
  await parent.waitForSelector('.msg-card', { timeout: 10000 });
  t.check(await parent.isVisible('.msg-kid:has-text("Message pour votre enfant")'), 'parent : « Message pour votre enfant… »');
  t.check(/Votre réponse/.test(await parent.getAttribute('.msg-reply-form textarea', 'placeholder')), 'parent : vouvoiement (« Votre réponse »)');

  // 4. Joueur 2 : ne voit pas la réponse du joueur 1
  await openMsgs(j2); await rowOf(j2, T_CLUB).click(); await j2.waitForSelector('.msg-card', { timeout: 10000 });
  t.check(!(await j2.isVisible('text=je préviens les copains')), 'joueur 2 : ne voit pas la réponse du joueur 1');

  // 5. Présidente : Envoyés, lectures, confirmations, réponse rangée, réponse à la personne
  await openMsgs(pres);
  await pres.click('.tabs .tab:has-text("Envoyés")'); await pres.waitForTimeout(2500);
  const stat = await rowOf(pres, T_CLUB).innerText();
  t.check(/👁 \d+\/\d+ ont lu/.test(stat) && /✓ 1\/\d+ ont confirmé/.test(stat), `bureau : « ont lu » et « ont confirmé » dans la liste (${stat.replace(/\s+/g, ' ').slice(0, 90)})`);
  await rowOf(pres, T_CLUB).click(); await pres.waitForSelector('.msg-stats', { timeout: 10000 });
  t.check(/Lu par \d+\/\d+/.test(await pres.textContent('.msg-stats summary')) && !(await pres.$('.msg-actions')), 'bureau : « Lu par x/y » sous la bulle, aucun bouton sur la page');
  await pres.click('.msg-card', { button: 'right' });
  const menu = await pres.$$eval('.rs-pop .rs-opt', os => os.map(o => o.textContent.trim()));
  t.check(menu.some(x => x === 'Copier') && menu.some(x => /^Relancer/.test(x)) && menu.includes('Modifier') && menu.includes('Supprimer'), `appui long : ${menu.join(' / ')}`);
  await pres.waitForTimeout(400); await t.shot(pres, `${view}-messages-4b-appui-long`);
  await pres.keyboard.press('Escape');
  t.check(await t.waitText(pres, 'je préviens les copains', 8000), 'bureau : la réponse du joueur est rangée sous le message');
  await pres.locator('.msg-reply-form textarea').first().fill('Super, merci Léo');
  await pres.locator('.msg-reply-form button[aria-label="Envoyer"]').first().click();
  t.check(await t.waitText(pres, 'Réponse envoyée à cette personne', 8000), 'bureau : répond à la personne');
  await pres.waitForTimeout(1500);
  await t.shot(pres, `${view}-messages-4-suivi`);
  await t.go(j1, '#/messages'); await j1.waitForTimeout(1200); await rowOf(j1, T_CLUB).click();
  t.check(await t.waitText(j1, 'Super, merci Léo', 8000), 'joueur : voit la réponse du bureau');

  // 6. Coach : à deux joueurs choisis, sans réponse
  await openMsgs(coach);
  await coach.click('button:has-text("+ Nouveau message")');
  await coach.waitForSelector('#modal-message:not(.hidden) #msg-all');
  await coach.uncheck('#msg-all');
  await coach.check(`input[name="msg-member"][value="${J1}"]`); await coach.check(`input[name="msg-member"][value="${J2}"]`);
  await coach.fill('#msg-title', T_COACH); await coach.fill('#msg-text', 'Rendez-vous 13h au vestiaire.');
  t.check(!(await coach.$('#msg-replies')) && !(await coach.$('#msg-pin')), 'coach : pas d’options (réservées au bureau)');
  await coach.click('#msg-form button[type=submit]');
  t.check(await t.waitText(coach, 'Message envoyé à 2 personnes', 10000), 'coach : envoyé à 2 joueurs choisis');
  await openMsgs(j3);
  t.check(!(await rowOf(j3, T_COACH).isVisible()), 'joueur 3 (non choisi) : ne reçoit pas le message du coach');
  await openMsgs(j2); await rowOf(j2, T_COACH).click(); await j2.waitForSelector('.msg-card', { timeout: 10000 });
  t.check(await j2.waitForSelector('.msg-reply-form', { timeout: 8000 }).then(() => true, () => false), 'joueur 2 : peut répondre au coach');

  // 7. La présidente (bureau) supprime le message du coach
  await openMsgs(pres); await pres.click('.tabs .tab:has-text("Envoyés")'); await pres.waitForTimeout(2500);
  await rowOf(pres, T_COACH).click(); await pres.waitForSelector('.msg-stats', { timeout: 10000 });
  await holdDelete(pres);
  t.check(await t.waitText(pres, 'Message supprimé', 8000), 'bureau : supprime le message d’un coach');
  await openMsgs(j2);
  t.check(!(await rowOf(j2, T_COACH).isVisible()), 'joueur 2 : le message supprimé a disparu');

  // 8. Épinglé : reste sur l'accueil une fois lu
  await t.go(j1, '#/agenda'); await t.go(j1, '#/'); await j1.waitForTimeout(3500);
  t.check(await j1.isVisible(`.msg-pinned:has-text("${T_CLUB}")`), 'joueur : le message épinglé reste sur l’accueil');

  // 9. Bureau : des personnes précises (recherche, cases à cocher) ; la fenêtre défile
  await openMsgs(pres);
  await pres.click('button:has-text("+ Nouveau message")');
  await pres.waitForSelector('#modal-message:not(.hidden) #msg-choose');
  t.check(await pres.$eval('#modal-message .modal-box', b => getComputedStyle(b).overflowY === 'auto' && b.scrollHeight > b.clientHeight), 'la fenêtre « Nouveau message » défile');
  await pres.check('#msg-choose');
  await pres.waitForSelector('.msg-search');
  await pres.fill('.msg-search', 'garnier');
  const shown = await pres.$$eval('.msg-pick-list label', ls => ls.filter(l => !l.hidden).map(l => l.innerText.trim()));
  t.check(shown.length >= 1 && shown.every(n => /garnier/i.test(n)), `recherche : seulement les noms trouvés (${shown.join(' / ')})`);
  await pres.locator('.msg-pick-list label:not([hidden])').first().locator('input').check();
  await pres.fill('.msg-search', 'joueur3');
  await pres.fill('.msg-search', '');
  const j3name = await j3.evaluate(() => window.RugbyAccount.profile().display_name);
  await pres.fill('.msg-search', j3name.split(' ')[0]);
  await pres.locator(`.msg-pick-list label:not([hidden]):has-text("${j3name}") input`).check();
  t.check(/2 personnes choisies/.test(await pres.textContent('.msg-count')), 'compteur « 2 personnes choisies »');
  await pres.fill('#msg-title', T_PICK);
  await pres.uncheck('#msg-replies');
  await t.shot(pres, `${view}-messages-5-choix`);
  await pres.click('#msg-form button[type=submit]');
  t.check(await t.waitText(pres, 'Message envoyé à 2 personnes', 10000), 'bureau : envoyé aux 2 personnes choisies');
  await openMsgs(j3);
  t.check(await rowOf(j3, T_PICK).isVisible(), 'la personne choisie reçoit le message');
  await rowOf(j3, T_PICK).click(); await j3.waitForSelector('.msg-card', { timeout: 10000 });
  t.check(await t.waitText(j3, 'pas de réponse possible', 8000) && !(await j3.$('.msg-reply-form')), 'bureau « pas de réponse » : message d’information');
  await openMsgs(j2);
  t.check(!(await rowOf(j2, T_PICK).isVisible()), 'une personne non choisie ne le reçoit pas');

  // Ménage
  await openMsgs(pres); await pres.click('.tabs .tab:has-text("Envoyés")'); await pres.waitForTimeout(2500);
  await rowOf(pres, T_PICK).click(); await pres.waitForSelector('.msg-stats', { timeout: 10000 });
  await holdDelete(pres);
  await pres.waitForTimeout(1500);
  await openMsgs(pres); await pres.click('.tabs .tab:has-text("Envoyés")'); await pres.waitForTimeout(2500);
  await rowOf(pres, T_CLUB).click(); await pres.waitForSelector('.msg-stats', { timeout: 10000 });
  await holdDelete(pres);
  await pres.waitForTimeout(1500);
  await t.done();
})();
