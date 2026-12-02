/* Liens vidéo (clips Veo…) sur un match et sur une stratégie (base de test, Séniors de RC Test).
   Le coach colle le lien ; le joueur voit « ▶ Voir la vidéo » / « ▶ Vidéo », qui ouvre le clip. Les liens sont retirés à la fin. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const MATCH = '30000000-0000-4000-8000-000000000004';
const CLIP = 'https://app.veo.co/matches/test-clip-combinaison/';
const STRAT = 'Croisée 10-12';

(async () => {
  console.log(`== ${view} ==`);
  const coach = await t.open(view);
  await t.login(coach, 'coach@exemple.test');
  await coach.evaluate(id => window.RugbyAccount.sb.from('team_events').update({ video_url: null }).eq('id', id), MATCH);
  await coach.evaluate(s => window.RugbyAccount.sb.from('drawings').update({ video_url: null }).eq('title', s), STRAT);

  // 1. Match : le coach colle le lien
  await t.go(coach, '#/agenda/' + MATCH); await coach.waitForTimeout(2500);
  const menuVideo = async label => { await coach.click('.ev-tools button[aria-haspopup="menu"]'); await coach.click(`.rs-menu .rs-opt:has-text("${label}")`); };
  await menuVideo('Ajouter la vidéo du match');
  t.check(await t.waitText(coach, 'Dans Veo : découpe le moment', 5000), 'aide : comment copier le lien du clip Veo');
  await coach.fill('.dialog-modal .dialog-input', 'pas un lien');
  await coach.click('.dialog-modal .dialog-ok');
  t.check(await t.waitText(coach, 'commence par https://', 5000), 'adresse invalide refusée');
  await menuVideo('Ajouter la vidéo du match');
  await t.dialog(coach, CLIP);
  await coach.waitForTimeout(2500);
  t.check(await coach.isVisible('button:has-text("▶ Voir la vidéo")'), 'match : vidéo ajoutée (« Voir la vidéo »)');
  await t.shot(coach, `${view}-video-1-match-coach`);

  // 2. Stratégie : menu « ⋯ » › Ajouter une vidéo
  await t.go(coach, '#/strategies'); await coach.waitForTimeout(3000);
  const card = coach.locator(`.lib-card:has-text("${STRAT}")`).first();
  await card.locator('.card-more').click();
  await coach.click('.rs-menu .rs-opt:has-text("Ajouter une vidéo")');
  await t.dialog(coach, CLIP);
  await coach.waitForTimeout(2500);
  t.check(await coach.locator(`.lib-card:has-text("${STRAT}") button:has-text("▶ Vidéo")`).first().isVisible(), 'stratégie : bouton « ▶ Vidéo » sur la carte');

  // 3. Joueur : voit et ouvre les deux vidéos
  const pl = await t.open(view);
  await t.login(pl, 'joueur@exemple.test');
  await t.go(pl, '#/agenda/' + MATCH); await pl.waitForTimeout(3000);
  t.check(await pl.isVisible('button:has-text("▶ Voir la vidéo")') && !(await pl.$('.ev-tools button[aria-haspopup="menu"]')), 'joueur : « Voir la vidéo », sans pouvoir la changer');
  // Le site de Veo n'est pas joignable depuis les tests : on vérifie l'adresse ouverte, dans un nouvel onglet
  await pl.evaluate(() => { window.__opened = []; window.open = (u, target) => { window.__opened.push([u, target]); return null; }; });
  await pl.click('button:has-text("▶ Voir la vidéo")');
  const opened = await pl.evaluate(() => window.__opened);
  t.check(opened.length === 1 && opened[0][0] === CLIP && opened[0][1] === '_blank', 'joueur : le clip Veo s’ouvre dans un nouvel onglet');
  await t.go(pl, '#/strategies'); await pl.waitForTimeout(3000);
  const pcard = pl.locator(`.lib-card:has-text("${STRAT}")`).first();
  await pcard.scrollIntoViewIfNeeded();
  await t.shot(pl, `${view}-video-2-strategie-joueur`);
  await pl.evaluate(() => { window.__opened = []; window.open = (u, target) => { window.__opened.push([u, target]); return null; }; });
  await pcard.locator('button:has-text("▶ Vidéo")').click();
  t.check((await pl.evaluate(() => window.__opened))[0]?.[0] === CLIP, 'joueur : la vidéo de la stratégie s’ouvre');

  // 4. Retirer : champ vidé
  await t.go(coach, '#/agenda/' + MATCH); await coach.waitForTimeout(2500);
  await menuVideo('Changer la vidéo');
  await t.dialog(coach, '');
  await coach.waitForTimeout(2500);
  t.check(!(await coach.isVisible('button:has-text("▶ Voir la vidéo")')), 'vidéo retirée (champ vidé)');
  await coach.evaluate(s => window.RugbyAccount.sb.from('drawings').update({ video_url: null }).eq('title', s), STRAT);
  await t.done();
})();
