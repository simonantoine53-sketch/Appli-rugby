/* Stats de match (base de test, Séniors de RC Test).
   - Coach : match passé contre AS Les Prés → Stats du match : saisie en direct (+1, annuler), tableau (temps de jeu),
     équipe (touche) ; enregistrement automatique.
   - Match avec compo (US Vallée Verte) : les joueurs de la feuille de match sont proposés.
   - Joueur : « Voir les stats », lecture seule ; Équipe › Stats : cumul de la saison ; fiche du membre.
   Les stats de test sont effacées au début et à la fin. */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const PAST = '30000000-0000-4000-8000-000000000004', WITH_SHEET = '30000000-0000-4000-8000-000000000002';

(async () => {
  console.log(`== ${view} ==`);
  const coach = await t.open(view);
  await t.login(coach, 'coach@exemple.test');
  const wipe = () => coach.evaluate(ids => window.RugbyAccount.sb.from('match_stats').delete().in('event_id', ids), [PAST, WITH_SHEET]);
  await wipe();

  // 1. Saisie en direct
  await t.go(coach, '#/agenda/' + PAST); await coach.waitForTimeout(2500);
  await coach.click('button:has-text("Stats du match")');
  await coach.waitForSelector('#modal-match-stats:not(.hidden) .mstats-player', { timeout: 15000 });
  const n = await coach.$$eval('.mstats-player', b => b.length);
  t.check(n >= 3, `joueurs proposés (réponses « Présent ») : ${n}`);
  const first = await coach.$eval('.mstats-player', e => e.getAttribute('aria-label').split(' :')[0]);
  t.check(await coach.isVisible('.mstats-step:has-text("L’action")') && await coach.isVisible('.mstats-group-title:has-text("Défense")'), 'en direct : étapes « 1 L’action », « 2 Le joueur », actions par famille');
  await coach.click('.mstats-actions .chip:has-text("Essai")');
  await coach.click('.mstats-player >> nth=0'); await coach.click('.mstats-player >> nth=0');
  t.check((await coach.$eval('.mstats-player >> nth=0', e => e.querySelector('.mstats-count').textContent)) === '2', 'en direct : +1 à chaque appui (2 essais)');
  t.check(/Dernière action : Essai/.test(await coach.$eval('.mstats-last', e => e.innerText)), 'bandeau « Dernière action »');
  await coach.click('.mstats-last button:has-text("Annuler")');
  t.check((await coach.$eval('.mstats-player >> nth=0', e => e.querySelector('.mstats-count').textContent)) === '1', 'annuler la dernière action');
  await coach.click('.mstats-actions .chip:has-text("Plaquage réussi")');
  for (let i = 0; i < 3; i++) await coach.click('.mstats-player >> nth=1');
  await coach.click('.mstats-actions .chip:has-text("Plaquage raté")');
  await coach.click('.mstats-player >> nth=1');
  const sum = await coach.$eval('.mstats-summary', e => e.innerText.replace(/\s+/g, ' '));
  t.check(/5 Points/.test(sum) && /3\/4 Plaquages/.test(sum) && /75 % Réussite/.test(sum), `bandeau : points, plaquages, réussite (${sum})`);
  await t.shot(coach, `${view}-stats-1-direct`);

  // 2. Tableau : temps de jeu
  await coach.click('.mstats-tabs .tab:has-text("Tableau")');
  await coach.fill('.mstats-table tbody tr:nth-child(1) td:nth-of-type(1) input', '80');
  await coach.press('.mstats-table tbody tr:nth-child(1) td:nth-of-type(1) input', 'Tab');
  await t.shot(coach, `${view}-stats-2-tableau`);
  // 3. Équipe : touche
  await coach.click('.mstats-tabs .tab:has-text("Équipe")');
  await coach.click('.mstats-phase:has(h4:text-is("Touche")) .mstats-phase-row:has-text("Gagnée") button[aria-label$="plus 1"]');
  await coach.click('.mstats-phase:has(h4:text-is("Touche")) .mstats-phase-row:has-text("Gagnée") button[aria-label$="plus 1"]');
  await coach.click('.mstats-phase:has(h4:text-is("Touche")) .mstats-phase-row:has-text("Perdue") button[aria-label$="plus 1"]');
  t.check(/2\/3 gagnées \(67 %\)/.test(await coach.$eval('.mstats-phase', e => e.innerText)), 'équipe : touche (2/3 gagnées, 67 %)');
  await t.shot(coach, `${view}-stats-3-equipe`);
  t.check(await coach.waitForFunction(() => document.querySelector('#mstats-state').classList.contains('saved'), null, { timeout: 8000 }).then(() => true, () => false), 'enregistré automatiquement');
  const saved = await coach.evaluate(id => window.RugbyAccount.sb.from('match_stats').select('data').eq('event_id', id).maybeSingle().then(r => r.data && r.data.data), PAST);
  const p0 = saved && saved.players[0];
  t.check(p0 && p0.tries === 1 && p0.minutes === 80 && saved.players[1].tk_ok === 3 && saved.team.touche.won === 2 && saved.team.touche.lost === 1, 'base : essais, temps de jeu, plaquages, touche bien enregistrés');
  await coach.click('[data-close="modal-match-stats"]');

  // 4. Match avec compo : les joueurs de la feuille de match
  await t.go(coach, '#/agenda/' + WITH_SHEET); await coach.waitForTimeout(2500);
  await coach.click('button:has-text("Stats du match")');
  await coach.waitForSelector('#modal-match-stats:not(.hidden) .mstats-player', { timeout: 15000 });
  const fromSheet = await coach.$$eval('.mstats-player', b => b.map(x => x.innerText.replace(/\s+/g, ' ')));
  t.check(fromSheet.length >= 15 && /^1 /.test(fromSheet[0]), `compo : joueurs de la feuille, avec leur numéro (${fromSheet.length})`);
  await coach.click('[data-close="modal-match-stats"]');

  // 5. Joueur : lecture seule
  const pl = await t.open(view);
  await t.login(pl, 'joueur@exemple.test');
  await t.go(pl, '#/agenda/' + PAST); await pl.waitForTimeout(3000);
  t.check(await pl.isVisible('button:has-text("Voir les stats")'), 'joueur : bouton « Voir les stats »');
  await pl.click('button:has-text("Voir les stats")');
  await pl.waitForSelector('#modal-match-stats:not(.hidden) .mstats-table', { timeout: 15000 });
  t.check(!(await pl.$('.mstats-table input')) && (await pl.$eval('.mstats-table', e => e.innerText)).includes(first.trim()), 'joueur : tableau en lecture seule');
  t.check(!(await pl.isVisible('.mstats-tabs .tab:has-text("En direct")')), 'joueur : pas de saisie en direct');
  await t.shot(pl, `${view}-stats-4-joueur`);
  await pl.click('[data-close="modal-match-stats"]');
  await t.go(pl, '#/team'); await pl.waitForTimeout(1500);
  await pl.click('.page-tabs .tab:has-text("Stats")'); await pl.waitForTimeout(4000);
  const season = await pl.$eval('.mstats-season', e => e.innerText).catch(() => '');
  t.check(/Stats de match · saison/.test(season) && season.includes(first.trim()), 'Équipe › Stats : cumul de la saison');
  await pl.evaluate(() => { const s = document.querySelector('.mstats-season'); if (s) s.scrollIntoView(); });
  await t.shot(pl, `${view}-stats-5-saison`);

  await wipe();
  await t.done();
})();
