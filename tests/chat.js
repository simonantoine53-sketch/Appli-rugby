/* Discussions entre joueurs (base de test, club RC Test), plusieurs comptes en parallèle.
   Désactivées par défaut → la présidente les active (Équipe › Club) ; joueur 1 confirme ses 18 ans, écrit à joueur 2 ;
   joueur 2 : non lu, lecture (« Lu » chez joueur 1), « … » quand il écrit, réponse en temps réel ; appui long : modifier,
   signaler (masqué tout de suite), la présidente rétablit ; supprimer ; couper les notifications ; groupe à trois ;
   message hors connexion envoyé au retour du réseau ; blocage. Aucune notification réelle : aucun appareil sur la base de test.
   Avant : remise à zéro des discussions du club sur la base de test (tests/sql/chat_reset.sql). */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const TAG = Date.now().toString().slice(-4);

(async () => {
  console.log(`== ${view} ==`);
  const [pres, j1, j2, j3] = await Promise.all([t.open(view), t.open(view), t.open(view), t.open(view)]);
  await Promise.all([t.login(pres, 'presidente@exemple.test'), t.login(j1, 'joueur@exemple.test'), t.login(j2, 'joueur2@exemple.test'), t.login(j3, 'joueur3@exemple.test')]);
  const nameOf = p => p.evaluate(() => window.RugbyAccount.profile().display_name);
  const [n2, n3] = await Promise.all([nameOf(j2), nameOf(j3)]);
  const msgs = async p => { await t.go(p, '#/agenda'); await t.go(p, '#/messages'); await p.waitForTimeout(2000); };
  const disc = async p => { await t.go(p, '#/agenda'); await t.go(p, '#/messages/discussions'); await p.waitForTimeout(2500); };
  const hold = async (p, sel, item) => { await p.click(sel, { button: 'right' }); await p.click(`.rs-pop .rs-opt:has-text("${item}")`); };
  const clubTab = async p => { await t.go(p, '#/agenda'); await t.go(p, '#/team'); await p.waitForTimeout(1500); await p.locator('.tabs .tab:has-text("club")').locator('visible=true').first().click(); await p.waitForSelector('#chat-enabled', { timeout: 15000 }); };

  // 1. Désactivées par défaut : pas d'onglet pour un joueur
  await msgs(j1);
  t.check(!(await j1.isVisible('.tabs .tab:has-text("Discussions")')), 'joueur : pas d’onglet Discussions tant que le bureau ne les a pas activées');

  // 2. La présidente active les discussions (Équipe › Club)
  await clubTab(pres);
  await pres.check('#chat-enabled'); await pres.click('.dialog-modal .dialog-ok');
  t.check(await t.waitText(pres, 'Discussions activées', 8000), 'bureau : discussions activées');
  await t.shot(pres, `${view}-chat-1-bureau`);

  // 3. Joueur 1 : confirmation 18 ans, nouvelle discussion avec joueur 2
  await j1.reload(); await j1.waitForTimeout(3000);
  await msgs(j1);
  t.check(await j1.isVisible('.tabs .tab:has-text("Discussions")'), 'joueur : onglet Discussions');
  await j1.click('.tabs .tab:has-text("Discussions")'); await j1.waitForSelector('#chat-adult', { timeout: 10000 });
  await j1.check('#chat-adult'); await j1.click('.chat-gate button:has-text("Continuer")');
  await j1.click('button:has-text("+ Nouvelle discussion")', { timeout: 10000 });
  await j1.waitForSelector('#chat-new-form .msg-search', { timeout: 10000 });
  await j1.fill('#chat-new-form .msg-search', n2.split(' ')[0]);
  await j1.locator(`#chat-new-form .msg-pick-list label:not([hidden]):has-text("${n2}") input`).check();
  await j1.click('#chat-new-form button[type=submit]');
  await j1.waitForSelector('#chat-input', { timeout: 10000 });
  await j1.fill('#chat-input', `Salut, tu passes me prendre samedi ? ${TAG}`);
  await j1.click('.chat-send');
  t.check(await j1.waitForSelector(`.bubble.mine:has-text("${TAG}")`, { timeout: 8000 }).then(() => true, () => false), 'joueur 1 : message envoyé (bulle à droite)');
  t.check(await t.waitText(j1, 'Distribué', 8000), 'joueur 1 : « Distribué »');

  // 4. Joueur 2 : non lu dans la liste, ouverture → « Lu » chez joueur 1 en direct
  await disc(j2);
  if (await j2.isVisible('#chat-adult')) { await j2.check('#chat-adult'); await j2.click('.chat-gate button:has-text("Continuer")'); await j2.waitForTimeout(2000); }
  t.check(await j2.waitForSelector('.chat-row.unread .chat-badge', { timeout: 10000 }).then(() => true, () => false), 'joueur 2 : discussion non lue (pastille)');
  await t.shot(j2, `${view}-chat-2-liste`);
  await j2.click('.chat-row'); await j2.waitForSelector(`.bubble.theirs:has-text("${TAG}")`, { timeout: 10000 });
  t.check(await j1.waitForFunction(() => /^Lu/.test((document.querySelector('.chat-read') || {}).textContent || ''), null, { timeout: 10000 }).then(() => true, () => false), 'joueur 1 : « Lu » s’affiche en direct');
  // « … » pendant que joueur 2 écrit
  await j2.waitForTimeout(1500);
  await j2.type('#chat-input', 'Oui je', { delay: 60 });
  t.check(await j1.waitForSelector('.chat-typing:not(.hidden)', { timeout: 8000 }).then(() => true, () => false), 'joueur 1 : les « … » quand joueur 2 écrit');
  await t.shot(j1, `${view}-chat-3-ecrit`);
  await j2.type('#chat-input', ' passe vers 13h', { delay: 20 });
  await j2.click('.chat-send');
  t.check(await j1.waitForSelector('.bubble.theirs:has-text("passe vers 13h")', { timeout: 10000 }).then(() => true, () => false), 'joueur 1 : réponse reçue en temps réel');

  // 5. Appui long : modifier (joueur 1) ; signaler (joueur 2) → masqué tout de suite
  await hold(j1, `.bubble.mine:has-text("${TAG}")`, 'Modifier');
  await t.dialog(j1, `Salut, tu passes me prendre samedi vers 13h ? ${TAG}`);
  t.check(await j2.waitForSelector('.bubble.theirs:has-text("vers 13h ?")', { timeout: 10000 }).then(() => true, () => false), 'joueur 2 : voit la modification en direct');
  await hold(j2, `.bubble.theirs:has-text("${TAG}")`, 'Signaler au bureau');
  await t.dialog(j2, 'Test de signalement');
  t.check(await t.waitText(j2, 'Message masqué après signalement', 8000), 'joueur 2 : message signalé masqué');
  t.check(await t.waitText(j1, 'Message masqué après signalement', 10000), 'joueur 1 : masqué aussi chez l’auteur');
  await t.shot(j2, `${view}-chat-4-signale`);

  // 6. La présidente voit le signalement avec le texte, et le rétablit
  await clubTab(pres);
  t.check(await t.waitText(pres, `vers 13h ? ${TAG}`, 10000) && await pres.isVisible('text=Test de signalement'), 'bureau : signalement reçu avec le texte et la raison');
  await t.shot(pres, `${view}-chat-5-signalement`);
  await pres.locator('.chat-report:not(.done) button:has-text("Rétablir")').first().click();
  t.check(await t.waitText(pres, 'Message rétabli', 8000), 'bureau : message rétabli');
  t.check(await j1.waitForSelector(`.bubble.mine:has-text("${TAG}")`, { timeout: 10000 }).then(() => true, () => false), 'joueur 1 : message de nouveau visible');
  // La présidente ne lit pas la discussion elle-même
  const presSees = await pres.evaluate(async () => (await window.RugbyAccount.sb.from('conversation_messages').select('id')).data.length);
  t.check(presSees === 0, 'bureau : n’a pas accès aux discussions des joueurs');

  // 7. Supprimer son message ; couper les notifications
  await j2.fill('#chat-input', 'Message à supprimer'); await j2.click('.chat-send');
  await j2.waitForSelector('.bubble.mine:not(.pending):has-text("Message à supprimer")', { timeout: 8000 });
  await hold(j2, '.bubble.mine:has-text("Message à supprimer")', 'Supprimer'); await j2.click('.dialog-modal .dialog-ok');
  t.check(await t.waitText(j1, 'Message supprimé', 10000), 'joueur 1 : « Message supprimé » en direct');
  await j2.click('.chat-head button[aria-label="Options de la discussion"]'); await j2.click('.rs-pop .rs-opt:has-text("Couper les notifications")');
  t.check(await t.waitText(j2, 'Notifications coupées', 8000), 'joueur 2 : notifications coupées pour cette discussion');

  // 8. Groupe à trois ; joueur 3 hors connexion : envoyé au retour du réseau
  await disc(j1);
  await j1.click('button:has-text("+ Nouvelle discussion")'); await j1.waitForSelector('#chat-new-form .msg-search', { timeout: 10000 });
  await j1.locator(`#chat-new-form .msg-pick-list label:has-text("${n2}") input`).check();
  await j1.locator(`#chat-new-form .msg-pick-list label:has-text("${n3}") input`).check();
  await j1.fill('#chat-group-name', 'Covoit ' + TAG);
  await j1.click('#chat-new-form button[type=submit]');
  await j1.waitForSelector('#chat-input', { timeout: 10000 });
  await j1.fill('#chat-input', 'Qui conduit samedi ?'); await j1.click('.chat-send');
  await j1.waitForSelector('.bubble.mine:not(.pending):has-text("Qui conduit")', { timeout: 8000 });
  await disc(j3);
  if (await j3.isVisible('#chat-adult')) { await j3.check('#chat-adult'); await j3.click('.chat-gate button:has-text("Continuer")'); await j3.waitForTimeout(2000); }
  await j3.click(`.chat-row:has-text("Covoit ${TAG}")`, { timeout: 10000 });
  await j3.waitForSelector('.bubble.theirs:has-text("Qui conduit")', { timeout: 10000 });
  t.check(await j3.isVisible('.chat-who'), 'groupe : le nom de l’auteur au-dessus de sa bulle');
  await j3.context().setOffline(true);
  await j3.fill('#chat-input', 'Moi, 4 places'); await j3.click('.chat-send');
  t.check(await t.waitText(j3, 'En attente', 5000), 'hors connexion : message « En attente… »');
  await j3.context().setOffline(false);
  await j3.evaluate(() => window.dispatchEvent(new Event('online')));
  t.check(await j1.waitForSelector('.bubble.theirs:has-text("Moi, 4 places")', { timeout: 15000 }).then(() => true, () => false), 'retour du réseau : le message part et arrive chez les autres');
  await t.shot(j1, `${view}-chat-6-groupe`);

  // 9. Blocage : joueur 2 bloque joueur 1 → plus d'envoi dans leur discussion
  await disc(j2); await j2.click(`.chat-row:has-text("${(await nameOf(j1))}")`); await j2.waitForSelector('#chat-input', { timeout: 10000 });
  await j2.click('.chat-head button[aria-label="Options de la discussion"]'); await j2.click('.rs-pop .rs-opt:has-text("Bloquer")'); await j2.click('.dialog-modal .dialog-ok');
  t.check(await t.waitText(j2, 'est bloqué', 8000), 'joueur 2 : bloque joueur 1');
  await disc(j1); await j1.click(`.chat-row:has-text("${n2}")`); await j1.waitForSelector('#chat-input', { timeout: 10000 });
  await j1.fill('#chat-input', 'Tu es là ?'); await j1.click('.chat-send');
  t.check(await t.waitText(j1, 'Impossible d’écrire', 8000), 'joueur 1 : ne peut plus écrire à qui l’a bloqué');

  // Ménage : la présidente coupe les discussions (les données de test sont effacées par chat_reset.sql)
  await clubTab(pres); await pres.uncheck('#chat-enabled');
  await t.waitText(pres, 'Discussions désactivées', 8000);
  await t.done();
})();
