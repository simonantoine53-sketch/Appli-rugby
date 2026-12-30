/* Recherche dans l'effectif, postes couverts, et démo (séance et covoiturage d'exemple, sans aucune écriture). */
const { harness } = require('./lib');
const t = harness();
const view = process.argv[2] || 'telephone';
const has = (page, sel) => page.waitForSelector(sel, { timeout: 15000 }).then(() => true, () => false);

async function effectif() {
  const coach = await t.open(view);
  await t.login(coach, 'coach@exemple.test');
  await t.go(coach, '#/team');
  t.check(await has(coach, '.members-find input'), 'effectif : recherche affichée');
  const seen = () => coach.$$eval('.member-row.clickable', r => r.filter(x => x.offsetParent).map(x => x.textContent));
  const search = async text => { await coach.fill('.members-find input', text); return seen(); };
  const all = (await seen()).length;
  let r = await search('leo');
  t.check(r.length >= 1 && r.every(x => /Léo/.test(x)), 'recherche sans accent : « leo » trouve Léo');
  r = await search('2e ligne');
  t.check(r.length >= 2 && r.length < all && r.every(x => /2e ligne/.test(x)), `recherche par poste (${r.length})`);
  r = await search('10');
  t.check(r.length === 1 && /n°10/.test(r[0]), 'recherche par numéro');
  await search('zzz');
  t.check(await coach.isVisible('text=Personne ne correspond.'), 'aucun résultat : message');
  await search('');
  const count = async label => { await coach.click(`.members-find .chip:has-text("${label}")`); return (await seen()).length; };
  const fw = await count('Avants'), bk = await count('Trois-quarts'), st = await count('Staff'), again = await count('Tous');
  t.check(fw && bk && st && fw + bk + st <= all && again === all, `filtres : ${fw} avants, ${bk} trois-quarts, ${st} staff sur ${all}`);
  await t.go(coach, '#/agenda/30000000-0000-4000-8000-000000000002');
  t.check(await has(coach, '.cover') && (await coach.$$('.cover-line')).length === 6, 'match : postes couverts par les présents');
}

async function demo(who) {
  const page = await t.open(view), writes = [];
  page.on('request', q => { if (/\/rest\/v1\//.test(q.url()) && !/demo_snapshot|count_demo/.test(q.url()) && !/GET|HEAD|OPTIONS/.test(q.method())) writes.push(q.method() + ' ' + q.url()); });
  await page.click('button:has-text("Voir la démo")');
  await page.click(`.dialog-choices button:has-text("Comme ${who}")`);
  await page.waitForLoadState('load');
  await t.waitText(page, 'Bonjour');
  await t.go(page, '#/seances');
  t.check(await has(page, '#hub-seances :text("Lancements et défense")'), `démo ${who} : séance d'exemple`);
  await page.click('#hub-seances :text("Lancements et défense")');
  t.check(await has(page, '.se-block') && (await page.$$('.se-block')).length === 7, `démo ${who} : programme ouvert`);
  if (who === 'coach') {
    await page.click('.se-block:nth-child(1) .se-move button:nth-child(2)');
    t.check(/Démo/.test(await page.textContent('.se-state')), 'démo coach : modification signalée comme non enregistrée');
    await t.shot(page, `${view}-demo-seance`);
  }
  await t.go(page, '#/agenda');
  await page.click('.ev-card:has-text("Collines") .ev-title');
  t.check(await has(page, '.rides .ride'), `démo ${who} : voitures d'exemple`);
  await page.waitForTimeout(800);
  t.check(!writes.length, `démo ${who} : aucune écriture vers la base ${writes.join(' ')}`);
}

(async () => {
  console.log(`== ${view} ==`);
  await Promise.all([effectif(), demo('coach'), demo('joueur')]);
  await t.done();
})();
