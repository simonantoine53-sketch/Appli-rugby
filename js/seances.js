/* Séances d'entraînement : une suite d'exercices chronométrés, avec le matériel à sortir et les stratégies du coach,
   rattachée (ou non) à un entraînement de l'agenda. Le staff prépare ; l'équipe la voit si le coach la montre.
   Sur le terrain : chrono plein écran (temps restant, exercice suivant, bip et vibration), qui marche sans réseau
   et survit à un rechargement de la page. Table training_sessions. */
(function () {
  'use strict';
  const E = window.RugbyEditor;
  const A = window.RugbyAccount;
  if (!A || !A.isActive()) { window.RugbySeances = { render: () => {}, forEvent: async () => null, upcoming: async () => null }; return; }
  const sb = A.sb;
  const AG = () => window.RugbyAgenda;
  const demo = () => !!(window.RugbyDemo && window.RugbyDemo.isOn());
  const track = (name, props) => { if (window.RugbyTrack) window.RugbyTrack.track(name, props); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls); b.type = 'button'; b.textContent = label; b.onclick = e => { e.stopPropagation(); fn(b); }; return b; };
  const icon = (label, title, fn) => { const b = btn(label, 'outline small icon-only', fn); b.title = title; b.setAttribute('aria-label', title); return b; };
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const uid = () => Math.random().toString(36).slice(2, 10);

  /* ---------- Catalogue ---------- */
  const KINDS = { warmup: 'Échauffement', skill: 'Technique', contact: 'Contact', strategy: 'Stratégie', game: 'Jeu', fitness: 'Physique', break: 'Pause', cooldown: 'Retour au calme' };
  // [clé, singulier, pluriel] : mêmes objets que l'éditeur, plus les chasubles
  const GEAR = [['ball', 'ballon', 'ballons'], ['bib', 'chasuble', 'chasubles'], ['disc', 'coupelle', 'coupelles'], ['cone', 'cône', 'cônes'], ['plot', 'plot', 'plots'], ['pole', 'piquet', 'piquets'],
    ['bag', 'sac de plaquage', 'sacs de plaquage'], ['shield', 'bouclier', 'boucliers'], ['ring', 'cerceau', 'cerceaux'], ['ladder', 'échelle', 'échelles'], ['sled', 'joug', 'jougs']];
  const IDEAS = [
    { kind: 'warmup', title: 'Touché en mouvement', min: 10, gear: { ball: 1, disc: 4, bib: 8 }, notes: 'Terrain réduit, passes courtes, on parle.' },
    { kind: 'warmup', title: 'Mobilité et activation', min: 8, gear: {} },
    { kind: 'skill', title: 'Passes en ligne, à 4', min: 10, gear: { ball: 4, disc: 8 }, notes: 'Mains en avant, on attaque le ballon.' },
    { kind: 'skill', title: '2 contre 1', min: 10, gear: { ball: 4, disc: 8 }, notes: 'Fixer le défenseur avant de donner.' },
    { kind: 'skill', title: 'Jeu au pied et réception', min: 10, gear: { ball: 6 } },
    { kind: 'contact', title: 'Plaquage au sac', min: 12, gear: { bag: 4 }, notes: 'Tête du bon côté, on serre les bras, on pousse sur les jambes.' },
    { kind: 'contact', title: 'Soutien et nettoyage au ruck', min: 12, gear: { ball: 2, shield: 4 } },
    { kind: 'contact', title: 'Mêlée au joug', min: 15, gear: { sled: 1, ball: 1 }, notes: 'Avants seulement ; les trois-quarts travaillent à part.' },
    { kind: 'strategy', title: 'Touche : annonces et sauts', min: 15, gear: { ball: 3 } },
    { kind: 'strategy', title: 'Lancements de jeu', min: 15, gear: { ball: 2, disc: 6 } },
    { kind: 'strategy', title: 'Montée défensive en ligne', min: 12, gear: { bib: 8, ball: 1 } },
    { kind: 'game', title: 'Opposition à thème', min: 15, gear: { ball: 1, bib: 12 } },
    { kind: 'fitness', title: 'Courses fractionnées', min: 10, gear: { disc: 6 } },
    { kind: 'break', title: 'Pause eau', min: 3, gear: {} },
    { kind: 'cooldown', title: 'Étirements et bilan', min: 5, gear: {} }
  ];
  const TYPICAL = [0, 2, 5, 13, 9, 11, 14];   // séance de départ, à adapter

  /* ---------- Modèle ---------- */
  function norm(row) {
    const d = Object.assign({ goal: '', target: 90, blocks: [], gear_note: '' }, row.data || {});
    d.blocks = (Array.isArray(d.blocks) ? d.blocks : []).map(b => Object.assign({ id: uid(), kind: 'skill', title: '', notes: '', drawing_id: null }, b, { min: Math.max(1, Math.min(120, Math.round(+b.min) || 10)), gear: Object.assign({}, b.gear) }));
    return Object.assign({}, row, { data: d });
  }
  const fromIdea = i => ({ id: uid(), kind: i.kind, title: i.title, min: i.min, notes: i.notes || '', drawing_id: null, gear: Object.assign({}, i.gear) });
  const total = s => s.data.blocks.reduce((n, b) => n + b.min, 0);
  /** Matériel à sortir : pour chaque objet, le plus grand besoin d'un exercice (le même matériel resert ensuite). */
  function gearOf(s) {
    const need = {};
    s.data.blocks.forEach(b => Object.entries(b.gear).forEach(([k, n]) => { need[k] = Math.max(need[k] || 0, +n || 0); }));
    return GEAR.filter(g => need[g[0]]).map(g => [g[0], need[g[0]], need[g[0]] > 1 ? g[2] : g[1]]);
  }
  const gearText = list => list.map(([, n, l]) => `${n} ${l}`).join(', ');
  const blockGear = b => GEAR.filter(g => b.gear[g[0]] > 0).map(g => [g[0], b.gear[g[0]], b.gear[g[0]] > 1 ? g[2] : g[1]]);
  /** Matériel dessiné dans une stratégie (le maximum sur ses étapes). */
  function gearFromDrawing(d) {
    const need = {};
    ((d && d.steps) || []).forEach(st => {
      const n = {};
      (st.objects || []).forEach(o => {
        const k = o.type === 'equip' ? (o.kind === 'balls' ? 'ball' : o.kind) : o.type === 'player' && o.ball ? 'ball' : null;
        if (k && GEAR.some(g => g[0] === k)) n[k] = (n[k] || 0) + (o.kind === 'balls' ? 3 : 1);
      });
      Object.keys(n).forEach(k => { need[k] = Math.max(need[k] || 0, n[k]); });
    });
    return need;
  }
  const evLabel = ev => `${ev.kind === 'training' ? '' : AG().label(ev) + ' · '}${AG().dayShort(ev.starts_at)} à ${AG().time(ev.starts_at)}`;
  /** Heure de début d'un exercice : l'heure réelle si la séance est rattachée à un entraînement, sinon la minute. */
  function startOf(s, ev, i) {
    const before = s.data.blocks.slice(0, i).reduce((n, b) => n + b.min, 0);
    return ev ? AG().time(+new Date(ev.starts_at) + before * 60e3) : `${before}′`;
  }

  /* ---------- Données ---------- */
  const COLS = 'id, team_id, event_id, title, data, shared, updated_at';
  let store = {};   // séances lues, par identifiant (et séances de la démo modifiées en mémoire)
  const remember = row => { const s = norm(row); store[s.id] = s; return s; };
  async function load(teamId) {
    const { data, error } = await sb.from('training_sessions').select(COLS).eq('team_id', teamId).order('updated_at', { ascending: false }).limit(200);
    if (error) throw error;
    return (data || []).map(r => (demo() && store[r.id]) || remember(r)).concat(demo() ? Object.values(store).filter(s => s.local && !(data || []).some(r => r.id === s.id)) : []);
  }
  async function forEvent(eventId) {
    const { data } = await sb.from('training_sessions').select(COLS).eq('event_id', eventId).maybeSingle();
    return data ? norm(data) : null;
  }
  async function trainings(teamId) {
    const { data } = await sb.from('team_events').select('*').eq('team_id', teamId).eq('cancelled', false).eq('kind', 'training').gte('starts_at', new Date(Date.now() - 3 * 3600e3).toISOString()).order('starts_at').limit(12);
    return data || [];
  }
  /** Accueil : le prochain entraînement et sa séance (null si rien n'est prévu). */
  async function upcoming(team) {
    const [ev] = await trainings(team.id);
    if (!ev) return null;
    const { data } = await sb.from('training_sessions').select('id, data').eq('event_id', ev.id).maybeSingle();
    return { ev, id: data && data.id, blocks: data ? ((data.data || {}).blocks || []).length : 0 };
  }
  async function create(fields) {
    const row = Object.assign({ id: crypto.randomUUID(), team_id: A.team().id, event_id: null, title: 'Séance', data: {}, shared: false }, fields);
    if (demo()) { const s = remember(Object.assign(row, { updated_at: new Date().toISOString() })); s.local = true; open(s.id); return; }
    const { error } = await sb.from('training_sessions').insert(row);
    if (error) return E.toast(error.code === '23505' ? 'Cet entraînement a déjà une séance.' : A.errMsg(error));
    track('session_create', { linked: !!row.event_id, blocks: (row.data.blocks || []).length });
    remember(row); open(row.id);
  }
  const open = id => E.go('seances', id);
  const typical = () => ({ target: 90, blocks: TYPICAL.map(i => fromIdea(IDEAS[i])) });
  /** Nouvelle séance : vide, séance de départ, ou copie d'une séance déjà faite. */
  async function start(ev, list) {
    const title = ev ? `Séance du ${new Date(ev.starts_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : 'Nouvelle séance';
    const past = (list || await load(A.team().id)).filter(s => s.data.blocks.length).slice(0, 4);
    const pick = await window.RugbyDialog.choose(ev ? 'Préparer la séance' : 'Nouvelle séance', 'Tu pourras tout changer ensuite.', [
      { value: 'typical', label: 'Partir d’une séance type', sub: `7 exercices, ${total(norm({ data: typical() }))} minutes, à adapter` },
      { value: 'empty', label: 'Partir de zéro', sub: 'tu ajoutes tes exercices un par un' }
    ].concat(past.map(s => ({ value: s.id, label: `Reprendre « ${s.title} »`, sub: `${plural(s.data.blocks.length, 'exercice', 'exercices')}, ${total(s)} min` }))));
    if (!pick) return;
    const src = past.find(s => s.id === pick);
    await create({ title, event_id: ev ? ev.id : null, data: src ? E.clone(src.data) : pick === 'typical' ? typical() : { target: 90, blocks: [] } });
  }

  /* ---------- Page ---------- */
  let seq = 0;
  async function render(root, id) {
    const my = ++seq;
    await flush();
    if (my !== seq) return;
    root.replaceChildren();
    const team = A.team();
    if (!team) { const c = el('div', 'soon-card', '<h2>Séances</h2><p>Rejoins ou crée ton équipe pour préparer tes entraînements.</p>'); c.appendChild(btn('Rejoindre mon équipe', 'primary', () => E.go('team'))); root.appendChild(c); return; }
    root.appendChild(el('p', 'muted', 'Chargement…'));
    try { if (id) await renderOne(root, id, my); else await renderList(root, team, my); } catch (err) {
      if (my !== seq) return;
      root.replaceChildren(window.RugbyOffline && window.RugbyOffline.isNetwork(err) ? window.RugbyOffline.card(() => render(root, id)) : el('p', 'library-empty', 'Erreur : ' + esc(A.errMsg(err))));
    }
  }

  async function renderList(root, team, my) {
    const [list, evs] = await Promise.all([load(team.id), trainings(team.id)]);
    if (my !== seq) return;
    const staff = A.isStaff();
    root.replaceChildren();
    const bar = el('div', 'page-bar se-page'); bar.appendChild(el('h2', 'page-title', 'Séances'));
    if (staff) { const acts = el('div', 'page-actions'); acts.appendChild(btn('+ Nouvelle séance', 'primary small', () => start(null, list))); bar.appendChild(acts); }
    root.appendChild(bar);
    const resume = resumeCard(); if (resume) root.appendChild(resume);

    const byEvent = {}; list.forEach(s => { if (s.event_id) byEvent[s.event_id] = s; });
    const next = evs.filter(ev => staff || byEvent[ev.id]).slice(0, staff ? 4 : 12);
    if (next.length) {
      root.appendChild(el('h4', 'home-h4 agenda-week', 'Prochains entraînements'));
      const box = el('div', 'agenda-list'); root.appendChild(box);
      next.forEach(ev => {
        const s = byEvent[ev.id], d = new Date(ev.starts_at);
        const c = el('div', 'ev-card se-event');
        c.appendChild(el('div', 'ev-date training', `<span>${d.toLocaleDateString('fr-FR', { weekday: 'short' })}</span><strong>${d.getDate()}</strong><span>${d.toLocaleDateString('fr-FR', { month: 'short' })}</span>`));
        const body = el('div', 'ev-body', `<div class="ev-meta"><span>${AG().time(ev.starts_at)}${ev.location ? ' · ' + esc(ev.location) : ''}</span></div><div class="ev-title">${s ? esc(s.title) : 'Séance à préparer'}</div>`);
        if (s) { body.appendChild(summaryLine(s)); c.onclick = () => open(s.id); if (window.RugbyA11y) window.RugbyA11y.clickable(body.querySelector('.ev-title'), `Ouvrir « ${s.title} »`); }
        else body.appendChild(btn('Préparer', 'secondary small', () => start(ev, list)));
        c.appendChild(body); box.appendChild(c);
      });
    }
    const shown = new Set(next.map(ev => (byEvent[ev.id] || {}).id));
    const rest = list.filter(s => !shown.has(s.id));
    if (rest.length) {
      root.appendChild(el('h4', 'home-h4 agenda-week', staff ? 'Toutes mes séances' : 'Séances passées'));
      const box = el('div', 'agenda-list'); root.appendChild(box);
      rest.forEach(s => {
        const c = el('div', 'se-row'); const b = el('div', 'grow', `<div class="ev-title">${esc(s.title)}</div>`); b.appendChild(summaryLine(s)); c.appendChild(b);
        c.onclick = () => open(s.id); if (window.RugbyA11y) window.RugbyA11y.clickable(b.firstChild, `Ouvrir « ${s.title} »`);
        box.appendChild(c);
      });
    }
    if (!next.length && !rest.length) {
      const c = el('div', 'soon-card', staff ? '<h2>Ta première séance</h2><p>Enchaîne tes exercices, ajoute tes stratégies : la durée et le matériel se calculent tout seuls. Sur le terrain, le chrono te dit quand passer à la suite.</p>'
        : '<h2>Pas de séance partagée</h2><p>Quand le coach montre le programme d’un entraînement, il apparaît ici.</p>');
      if (staff) c.appendChild(btn('Préparer une séance', 'primary', () => start(null, list)));
      root.appendChild(c);
    }
  }
  const summaryLine = s => el('div', 'ev-place', `${plural(s.data.blocks.length, 'exercice', 'exercices')} · ${total(s)} min${A.isStaff() && s.shared ? ' · <span class="se-shared">visible par l’équipe</span>' : ''}`);

  /* ---------- Une séance ---------- */
  let cur = null, timer = null, stateEl = null;   // cur = { s, ev, staff, openId, drawings }
  // Changements faits sans réseau, gardés sur l'appareil par séance : { id: { user, patch } }
  const pending = () => { try { return JSON.parse(localStorage.getItem('rugbeo-seance-attente') || '{}') || {}; } catch (e) { return {}; } };
  function setPending(id, value) {
    const all = pending(); if (value) all[id] = value; else delete all[id];
    try { if (Object.keys(all).length) localStorage.setItem('rugbeo-seance-attente', JSON.stringify(all)); else localStorage.removeItem('rugbeo-seance-attente'); return true; } catch (e) { return false; }
  }
  function save() {
    if (!cur || !cur.staff) return;
    const s = cur.s;
    if (demo()) { stateEl.textContent = 'Démo : rien n’est enregistré'; return; }
    clearTimeout(timer); stateEl.textContent = 'Enregistrement…'; stateEl.classList.remove('err');
    timer = setTimeout(() => flush(s), 700);
    cur.dirty = true;
  }
  /** Envoie les changements en attente (aussi en quittant la page). Sans réseau : gardés sur l'appareil. */
  async function flush() {
    clearTimeout(timer);
    if (!cur || !cur.dirty) return;
    const c = cur, s = c.s, patch = { title: s.title.trim() || 'Séance', data: s.data, shared: s.shared, event_id: s.event_id };
    c.dirty = false;
    const { error } = await sb.from('training_sessions').update(patch).eq('id', s.id);
    if (!error) { setPending(s.id, null); if (c === cur && !c.dirty && stateEl) stateEl.textContent = 'Enregistré ✓'; return; }
    if (window.RugbyOffline && window.RugbyOffline.isNetwork(error)) {
      const kept = setPending(s.id, { user: A.authUser().id, patch });
      if (stateEl) stateEl.textContent = kept ? 'Hors ligne : gardé sur cet appareil' : 'Hors ligne : non enregistré';
    } else { c.dirty = c === cur; if (stateEl) { stateEl.textContent = 'Non enregistré'; stateEl.classList.add('err'); } E.toast('Séance non enregistrée : ' + A.errMsg(error)); }
  }
  async function sendPending() {
    if (!navigator.onLine || !A.isLoggedIn()) return;
    const mine = Object.entries(pending()).filter(([, p]) => p.user === A.authUser().id); let ok = 0, ko = 0;
    for (const [id, p] of mine) {
      const { error } = await sb.from('training_sessions').update(p.patch).eq('id', id);
      if (error && window.RugbyOffline && window.RugbyOffline.isNetwork(error)) return;
      setPending(id, null); if (error) ko++; else ok++;
    }
    if (ko) E.toast('Une séance modifiée hors ligne n’a pas pu être enregistrée.');
    else if (ok) { E.toast(ok > 1 ? 'Séances enregistrées.' : 'Séance enregistrée.'); if (stateEl && stateEl.isConnected && !cur.dirty) stateEl.textContent = 'Enregistré ✓'; }
  }
  window.addEventListener('online', () => setTimeout(sendPending, 1500));
  setTimeout(sendPending, 5000);
  window.addEventListener('hashchange', () => { if (!/^#\/seances\/./.test(location.hash)) { flush(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  async function renderOne(root, id, my) {
    let s = demo() && store[id];
    if (!s) {
      const { data, error } = await sb.from('training_sessions').select(COLS).eq('id', id).maybeSingle();
      if (error) throw error;
      if (data) s = remember(data);
      const p = pending()[id]; if (s && p && p.user === A.authUser().id) Object.assign(s, p.patch), s = remember(s);
    }
    if (my !== seq) return;
    if (!s) { root.replaceChildren(el('p', 'library-empty', 'Cette séance n’existe plus, ou n’est pas partagée avec l’équipe.'), btn('‹ Séances', 'outline', () => E.go('seances'))); return; }
    if (A.team().id !== s.team_id) A.selectTeam(s.team_id);
    const [evRes, roster] = await Promise.all([
      s.event_id ? sb.from('team_events').select('*').eq('id', s.event_id).maybeSingle() : { data: null },
      s.event_id && AG().roster ? AG().roster({ id: s.event_id, team_id: s.team_id }).catch(() => null) : null
    ]);
    if (my !== seq) return;
    cur = { s, ev: evRes.data, roster, staff: A.isStaff(), openId: null, drawings: {}, root };
    await loadDrawings();
    if (my !== seq) return;
    draw();
  }
  async function loadDrawings() {
    const ids = [...new Set(cur.s.data.blocks.map(b => b.drawing_id).filter(x => x && !cur.drawings[x]))];
    if (!ids.length) return;
    const c = cur;
    const { data } = await sb.from('drawings').select('id, title, data').in('id', ids);
    (data || []).forEach(d => { c.drawings[d.id] = d; });
  }

  function draw() {
    const { s, ev, staff, root } = cur;
    root.replaceChildren();
    root.appendChild(btn('‹ Séances', 'ghost back-link', () => E.go('seances')));
    const head = el('div', 'ev-detail se-head');
    if (staff) {
      const t = el('input', 'se-title'); t.value = s.title; t.maxLength = 120; t.setAttribute('aria-label', 'Nom de la séance'); t.oninput = () => { s.title = t.value; save(); }; head.appendChild(t);
      const g = el('input', 'se-goal'); g.value = s.data.goal; g.maxLength = 200; g.placeholder = 'Objectif de la séance (facultatif)'; g.setAttribute('aria-label', 'Objectif de la séance'); g.oninput = () => { s.data.goal = g.value; save(); }; head.appendChild(g);
    } else { head.appendChild(el('h2', '', esc(s.title))); if (s.data.goal) head.appendChild(el('p', 'ev-notes', esc(s.data.goal))); }
    if (ev) {
      const l = el('div', 'ev-lines', `<div><strong>${esc(evLabel(ev))}</strong>${ev.location ? ' · ' + esc(ev.location) : ''}</div>`);
      head.appendChild(l);
      if (cur.roster) head.appendChild(el('div', 'se-roster', `<strong>${plural(cur.roster.yes.length, 'présent', 'présents')}</strong>${cur.roster.maybe.length ? `, ${cur.roster.maybe.length} peut-être` : ''}${AG().split ? ' · ' + AG().split(cur.roster.yes) : ''}`));
    }
    const tools = el('div', 'ev-tools');
    const play = btn('▶ Lancer le chrono', 'primary', () => chronoStart(s)); play.disabled = !s.data.blocks.length;
    if (staff) tools.appendChild(play);
    if (staff) {
      const more = icon('⋯', 'Plus d’actions : envoyer, imprimer, dupliquer, supprimer', () => window.RugbySelect.openMenu(more, [
        ['Envoyer le programme sur WhatsApp', shareText], ['Imprimer la fiche', print], ['Dupliquer', duplicate], ['Supprimer la séance', remove, 'danger']], s.title));
      more.setAttribute('aria-haspopup', 'menu'); tools.append(more, btn(ev ? 'Changer de date' : 'Rattacher à un entraînement', 'outline small', link));
    }
    if (ev) tools.appendChild(btn('Voir l’entraînement', 'outline small', () => E.go('agenda', ev.id)));
    head.appendChild(tools);
    if (staff) {
      const sh = el('label', 'se-share', '<input type="checkbox"><span><strong>Montrer à l’équipe</strong><small>Les joueurs voient le programme et tes consignes.</small></span>');
      const cb = sh.querySelector('input'); cb.checked = s.shared;
      cb.onchange = () => { s.shared = cb.checked; save(); track('session_share', { on: s.shared }); }; head.appendChild(sh);
      stateEl = el('small', 'muted se-state', demo() ? 'Démo : rien n’est enregistré' : cur.dirty ? 'Enregistrement…' : ''); stateEl.setAttribute('role', 'status'); head.appendChild(stateEl);
    }
    root.appendChild(head);
    cur.sum = el('div', 'se-sum'); root.appendChild(cur.sum); drawSum();
    const list = el('ol', 'se-blocks'); root.appendChild(list);
    s.data.blocks.forEach((b, i) => list.appendChild(blockCard(b, i)));
    if (!s.data.blocks.length) root.appendChild(el('p', 'library-empty', staff ? 'Ajoute ton premier exercice.' : 'Le programme est vide pour l’instant.'));
    if (staff) {
      const add = el('div', 'se-add');
      add.append(btn('+ Exercice', 'primary', addIdea), btn('+ Une de mes stratégies', 'outline', addStrategy));
      root.appendChild(add);
    }
  }
  /** Durée totale (comparée au temps prévu) et matériel à sortir. */
  function drawSum() {
    const { s, staff } = cur, n = total(s), target = +s.data.target || 90, over = n - target;
    const box = cur.sum; box.replaceChildren();
    const row = el('div', 'se-total', `<strong>${n} min</strong><span class="muted">${!staff ? '' : over > 0 ? `<span class="se-over">${over} min de trop</span>` : over < 0 ? `encore ${-over} min libres` : 'pile dans le temps'}</span>`);
    if (staff) {
      const sel = el('select', 'select small'); sel.setAttribute('aria-label', 'Durée prévue');
      [...new Set([45, 60, 75, 90, 105, 120, target])].sort((a, b) => a - b).forEach(m => { const o = el('option'); o.value = m; o.textContent = `Prévu : ${m} min`; o.selected = m === target; sel.appendChild(o); });
      sel.onchange = () => { s.data.target = +sel.value; save(); drawSum(); }; row.appendChild(sel);
    }
    box.appendChild(row);
    const bar = el('div', 'se-bar'); bar.setAttribute('aria-hidden', 'true');
    s.data.blocks.forEach(b => { const i = el('i', 'k-' + b.kind); i.style.width = 100 * b.min / Math.max(n, target) + '%'; bar.appendChild(i); });
    box.appendChild(bar);
    const g = gearOf(s);
    if (g.length) box.appendChild(el('p', 'se-gear', `<strong>Matériel à sortir</strong> : ${esc(gearText(g))}`));
  }
  const redraw = focus => { draw(); if (focus) { const c = cur.root.querySelector(`[data-block="${focus}"]`); if (c) { c.scrollIntoView({ block: 'nearest' }); const f = c.querySelector('.se-open'); if (f) f.focus({ preventScroll: true }); } } };

  function blockCard(b, i) {
    const { s, ev, staff } = cur, blocks = s.data.blocks, isOpen = staff && cur.openId === b.id;
    const li = el('li', 'se-block k-' + b.kind + (isOpen ? ' open' : '')); li.dataset.block = b.id;
    const top = el('div', 'se-top');
    top.appendChild(el('span', 'se-when', esc(startOf(s, ev, i))));
    const main = el(staff ? 'button' : 'div', 'se-open', `<strong>${esc(b.title || 'Exercice sans nom')}</strong><small>${KINDS[b.kind] || ''} · ${b.min} min${blockGear(b).length ? ' · ' + esc(gearText(blockGear(b))) : ''}</small>`);
    if (staff) { main.type = 'button'; main.setAttribute('aria-expanded', String(isOpen)); main.onclick = () => { cur.openId = isOpen ? null : b.id; redraw(b.id); }; }
    top.appendChild(main);
    if (staff) {
      const move = d => { blocks.splice(i, 1); blocks.splice(i + d, 0, b); save(); redraw(b.id); };
      const nav = el('div', 'se-move'), up = icon('↑', `Monter « ${b.title} »`, () => move(-1)), down = icon('↓', `Descendre « ${b.title} »`, () => move(1));
      up.disabled = !i; down.disabled = i === blocks.length - 1; nav.append(up, down); top.appendChild(nav);
    }
    li.appendChild(top);
    const d = b.drawing_id && cur.drawings[b.drawing_id];
    if (!isOpen && b.notes) li.appendChild(el('p', 'se-notes', esc(b.notes)));
    if (d) {
      const st = ((d.data || {}).steps || [])[0] || {};
      const t = el('button', 'se-thumb'); t.type = 'button'; t.setAttribute('aria-label', `Ouvrir la stratégie « ${d.title} »`);
      t.appendChild(E.thumbSvg((d.data || {}).settings, st.objects || [])); t.appendChild(el('span', '', 'Voir l’animation'));
      t.onclick = async () => { await flush(); A.openById(d.id); };
      li.appendChild(t);
    } else if (b.drawing_id) li.appendChild(el('p', 'muted small', 'Stratégie privée ou supprimée : publie-la à l’équipe pour que tout le staff la voie.'));
    if (isOpen) li.appendChild(blockForm(b, i, li));
    return li;
  }
  function blockForm(b, i, li) {
    const { s } = cur, f = el('div', 'se-form');
    // Les champs mettent à jour la ligne sans tout redessiner (le curseur reste dans le champ)
    const sync = () => {
      const m = li.querySelector('.se-open'); m.querySelector('strong').textContent = b.title || 'Exercice sans nom';
      m.querySelector('small').textContent = `${KINDS[b.kind]} · ${b.min} min${blockGear(b).length ? ' · ' + gearText(blockGear(b)) : ''}`;
      cur.root.querySelectorAll('.se-when').forEach((w, k) => { w.textContent = startOf(s, cur.ev, k); });
      drawSum(); save();
    };
    const field = (label, node) => { const l = el('label', '', `<span>${label}</span>`); l.appendChild(node); return l; };
    const t = el('input'); t.value = b.title; t.maxLength = 80; t.oninput = () => { b.title = t.value; sync(); };
    f.appendChild(field('Nom de l’exercice', t));
    const row = el('div', 'se-2');
    const k = el('select', 'select'); Object.entries(KINDS).forEach(([v, l]) => { const o = el('option'); o.value = v; o.textContent = l; o.selected = v === b.kind; k.appendChild(o); });
    k.onchange = () => { li.classList.replace('k-' + b.kind, 'k-' + k.value); b.kind = k.value; sync(); };
    row.appendChild(field('Type', k));
    row.appendChild(el('div', 'se-field', '<span>Durée</span>')); row.lastChild.appendChild(stepper(() => b.min, v => { b.min = v; sync(); }, 1, 120, 'minutes', v => v + ' min', v => (v >= 10 ? 5 : 1)));
    f.appendChild(row);
    const n = el('textarea'); n.rows = 3; n.maxLength = 600; n.value = b.notes; n.placeholder = 'Consignes, points clés, organisation…'; n.oninput = () => { b.notes = n.value; save(); };
    f.appendChild(field('Consignes', n));
    const g = el('div', 'se-field', '<span>Matériel</span>'), chips = el('div', 'se-gears');
    const drawGear = () => {
      chips.replaceChildren(...GEAR.filter(x => b.gear[x[0]] > 0).map(x => { const c = el('div', 'se-gear-item', `<span>${x[2].charAt(0).toUpperCase() + x[2].slice(1)}</span>`); c.appendChild(stepper(() => b.gear[x[0]] || 0, v => { if (v) b.gear[x[0]] = v; else { delete b.gear[x[0]]; drawGear(); } sync(); }, 0, 60, x[2])); return c; }));
      const left = GEAR.filter(x => !b.gear[x[0]]);
      const a = btn('+ Matériel', 'outline small', () => window.RugbySelect.openMenu(a, left.map(x => [x[2].charAt(0).toUpperCase() + x[2].slice(1), () => { b.gear[x[0]] = x[0] === 'sled' ? 1 : 4; drawGear(); sync(); }]), 'Ajouter du matériel'));
      a.setAttribute('aria-haspopup', 'menu'); if (left.length) chips.appendChild(a);
    };
    drawGear(); g.appendChild(chips); f.appendChild(g);
    const acts = el('div', 'ev-tools');
    acts.append(btn('Terminé', 'secondary small', () => { cur.openId = null; redraw(b.id); }),
      btn('Dupliquer', 'outline small', () => { const c = E.clone(b); c.id = uid(); s.data.blocks.splice(i + 1, 0, c); cur.openId = c.id; save(); redraw(c.id); }),
      btn('Retirer', 'outline small danger', () => { s.data.blocks.splice(i, 1); cur.openId = null; save(); draw(); }));
    f.appendChild(acts);
    return f;
  }
  function stepper(get, set, min, max, name, fmt, step) {
    const w = el('div', 'se-stepper'), v = el('output', '', ''), show = () => { v.textContent = fmt ? fmt(get()) : get(); less.disabled = get() <= min; plus.disabled = get() >= max; };
    const by = up => { const x = get(), st = step ? step(up ? x : x - 1) : 1; set(Math.max(min, Math.min(max, up ? (Math.floor(x / st) + 1) * st : (Math.ceil(x / st) - 1) * st))); show(); };
    const less = icon('−', `Moins de ${name}`, () => by(false)), plus = icon('+', `Plus de ${name}`, () => by(true));
    w.append(less, v, plus); show(); return w;
  }

  /* ---------- Ajouts et actions ---------- */
  function add(b, openIt) { cur.s.data.blocks.push(b); cur.openId = openIt ? b.id : null; save(); track('session_block', { kind: b.kind, drawing: !!b.drawing_id }); redraw(b.id); }
  async function addIdea() {
    const v = await window.RugbyDialog.choose('Ajouter un exercice', '', [{ value: 'new', label: 'Mon exercice', sub: 'nom, durée, matériel et consignes à ta façon' }]
      .concat(IDEAS.map((x, i) => ({ value: 'i' + i, label: x.title, sub: `${KINDS[x.kind]} · ${x.min} min` }))));
    if (!v) return;
    if (v === 'new') add({ id: uid(), kind: 'skill', title: '', min: 10, notes: '', drawing_id: null, gear: {} }, true);
    else add(fromIdea(IDEAS[+v.slice(1)]));
  }
  async function addStrategy() {
    const { data, error } = await sb.from('drawings').select('id, title, data, visibility, owner_id, team_id').order('updated_at', { ascending: false }).limit(60);
    if (error) return E.toast(A.errMsg(error));
    const mine = (data || []).filter(d => d.owner_id === A.user().id || (d.team_id === cur.s.team_id && d.visibility === 'team'));
    if (!mine.length) { if (await window.RugbyDialog.confirm('Tu n’as pas encore de stratégie. En dessiner une maintenant ?', { title: 'Aucune stratégie', ok: 'Dessiner' })) { await flush(); E.startNewDrawing(); } return; }
    const v = await window.RugbyDialog.choose('Ajouter une stratégie', '', mine.map(d => ({ value: d.id, label: d.title || 'Sans titre', sub: [(d.data || {}).category, plural(((d.data || {}).steps || []).length, 'étape', 'étapes'), d.visibility === 'team' ? 'publiée' : 'privée'].filter(Boolean).join(' · ') })));
    const d = v && mine.find(x => x.id === v); if (!d) return;
    cur.drawings[d.id] = d;
    add({ id: uid(), kind: 'strategy', title: d.title || 'Stratégie', min: 15, notes: '', drawing_id: d.id, gear: gearFromDrawing(d.data) });
  }
  async function link() {
    const { s } = cur, evs = await trainings(s.team_id);
    const { data: taken } = await sb.from('training_sessions').select('event_id').in('event_id', evs.map(e => e.id));
    const free = evs.filter(e => !(taken || []).some(t => t.event_id === e.id) && e.id !== s.event_id);
    const choices = free.map(e => ({ value: e.id, label: evLabel(e), sub: e.location || '' })).concat(s.event_id ? [{ value: 'none', label: 'Détacher de la date', sub: 'la séance reste dans ta liste' }] : []);
    if (!choices.length) { E.toast('Aucun entraînement libre dans l’agenda : crée-le d’abord.'); return; }
    const v = await window.RugbyDialog.choose('Rattacher à un entraînement', '', choices);
    if (!v) return;
    s.event_id = v === 'none' ? null : v; cur.dirty = true;
    if (demo()) { cur.ev = evs.find(e => e.id === v) || null; cur.roster = null; draw(); return; }
    await flush(); render(cur.root, s.id);
  }
  async function duplicate() { await flush(); const s = cur.s; await create({ title: (s.title + ' (copie)').slice(0, 120), data: E.clone(s.data) }); E.toast('Copie créée.'); }
  async function remove() {
    const s = cur.s;
    if (!await window.RugbyDialog.confirm(`Supprimer « ${s.title} » ? L’entraînement reste dans l’agenda.`, { ok: 'Supprimer', danger: true })) return;
    clearTimeout(timer); cur.dirty = false;
    if (!demo()) { const { error } = await sb.from('training_sessions').delete().eq('id', s.id); if (error) return E.toast(A.errMsg(error)); }
    delete store[s.id]; cur = null; E.toast('Séance supprimée.'); E.go('seances');
  }
  function shareText() {
    const { s, ev } = cur, g = gearOf(s);
    const text = [`*${s.title}*${ev ? '\n' + evLabel(ev) + (ev.location ? ', ' + ev.location : '') : ''}`, s.data.goal ? `Objectif : ${s.data.goal}` : null, '',
      ...s.data.blocks.map((b, i) => `${startOf(s, ev, i)} · ${b.title} (${b.min} min)`), '', g.length > 0 && `Matériel : ${gearText(g)}`].filter(x => x || x === '').join('\n').trim();
    track('session_whatsapp'); window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
  }
  /** Fiche papier (A4), en noir : une ligne par exercice, avec son schéma. */
  function print() {
    const { s, ev } = cur, w = window.open('', '_blank');
    if (!w) { E.toast('Autorise les fenêtres surgissantes pour imprimer la fiche.'); return; }
    const svg = b => { const d = cur.drawings[b.drawing_id]; return d ? new XMLSerializer().serializeToString(E.thumbSvg((d.data || {}).settings, (((d.data || {}).steps || [])[0] || {}).objects || [])) : ''; };
    const g = gearOf(s);
    w.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(s.title)}</title><style>@page{size:A4;margin:12mm}body{font:13px/1.45 Arial,sans-serif;margin:0 auto;max-width:190mm}h1{font-size:21px;margin:0 0 4px}p{margin:4px 0}table{width:100%;border-collapse:collapse;margin-top:10px}td,th{border:1px solid;padding:7px;text-align:left;vertical-align:top}tr{break-inside:avoid}td:first-child{white-space:nowrap;font-weight:bold}svg{width:62mm;display:block;-webkit-print-color-adjust:exact;print-color-adjust:exact}.n{white-space:pre-wrap}@media print{.bar{display:none}}</style></head><body><p class="bar"><button onclick="window.print()">Imprimer / enregistrer en PDF</button></p><h1>${esc(s.title)}</h1><p>${[ev && esc(evLabel(ev)), ev && ev.location && esc(ev.location), total(s) + ' min'].filter(Boolean).join(' · ')}</p>${s.data.goal ? `<p><b>Objectif :</b> ${esc(s.data.goal)}</p>` : ''}${g.length ? `<p><b>Matériel :</b> ${esc(gearText(g))}</p>` : ''}<table>${s.data.blocks.map((b, i) => `<tr><td>${esc(startOf(s, ev, i))}<br>${b.min} min</td><td><b>${esc(b.title)}</b><br>${KINDS[b.kind]}${blockGear(b).length ? ' · ' + esc(gearText(blockGear(b))) : ''}${b.notes ? `<p class="n">${esc(b.notes)}</p>` : ''}${svg(b)}</td></tr>`).join('')}</table></body></html>`);
    w.document.close(); w.focus(); setTimeout(() => { try { w.print(); } catch (e) { /* bouton dans la page */ } }, 400);
    track('session_print');
  }

  /* ---------- Chrono de terrain ---------- */
  // État gardé sur l'appareil : { id, title, user, i, end (heure de fin si en marche), left (ms si en pause), began, blocks }
  const KEY = 'rugbeo-chrono';
  let ch = null, tick = null, wake = null, audio = null, screen_ = null, warned = {};
  const store2 = () => { try { if (ch) localStorage.setItem(KEY, JSON.stringify(ch)); else localStorage.removeItem(KEY); } catch (e) { /* stockage bloqué */ } };
  const saved = () => { try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); return c && Date.now() - c.began < 6 * 3600e3 && A.authUser() && c.user === A.authUser().id ? c : null; } catch (e) { return null; } };
  const left = () => (ch.end ? ch.end - Date.now() : ch.left);
  const mmss = ms => { const n = Math.abs(ms >= 0 ? Math.ceil(ms / 1000) : Math.floor(ms / 1000)); return `${ms <= -1000 ? '+' : ''}${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  function beep(times) {
    if (navigator.vibrate) navigator.vibrate(times > 1 ? [400, 150, 400, 150, 600] : 250);
    if (!audio) return;
    for (let k = 0; k < times; k++) { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + k * 0.35; o.type = 'square'; o.frequency.value = times > 1 ? 880 : 660; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.3); }
  }
  async function keepAwake() { try { if (screen_ && navigator.wakeLock && !document.hidden) wake = await navigator.wakeLock.request('screen'); } catch (e) { /* refusé (batterie faible) */ } }
  document.addEventListener('visibilitychange', keepAwake);
  async function chronoStart(s) {
    const old = saved();
    if (old) {
      const v = await window.RugbyDialog.choose('Un chrono est déjà en cours', `${old.title}, exercice ${old.i + 1} sur ${old.blocks.length}`, [{ value: 'go', label: 'Reprendre ce chrono' }, { value: 'new', label: 'Recommencer du début', sub: s.title }]);
      if (!v) return;
      if (v === 'go') return chronoOpen(old);
    }
    ch = { id: s.id, title: s.title, user: A.authUser().id, i: 0, began: Date.now(), left: 0, end: Date.now() + s.data.blocks[0].min * 60e3, blocks: s.data.blocks.map(b => ({ title: b.title, min: b.min, kind: b.kind, notes: b.notes, gear: gearText(blockGear(b)) })) };
    track('session_timer', { blocks: ch.blocks.length });
    chronoOpen(ch);
  }
  function chronoOpen(state) {
    ch = state; warned = {}; store2();
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) { audio = null; }
    if (screen_) screen_.remove();
    const back = document.activeElement;
    screen_ = el('div', 'chrono'); screen_.setAttribute('role', 'dialog'); screen_.setAttribute('aria-modal', 'true'); screen_.setAttribute('aria-label', 'Chrono de la séance');
    screen_.innerHTML = `<div class="chrono-head"><span class="chrono-pos"></span><span class="chrono-end"></span></div><div class="chrono-dots" aria-hidden="true"></div>
      <div class="chrono-main"><div class="chrono-kind"></div><h2 aria-live="polite"></h2><div class="chrono-time" role="timer"></div><div class="chrono-prog" aria-hidden="true"><i></i></div><p class="chrono-notes"></p><p class="chrono-gear"></p></div>
      <div class="chrono-next"></div><div class="chrono-btns"></div>`;
    const go = d => { const i = ch.i + d; if (i < 0) return; if (i >= ch.blocks.length) return chronoEnd(); ch.i = i; warned = {}; const ms = ch.blocks[i].min * 60e3; if (ch.end) ch.end = Date.now() + ms; else ch.left = ms; store2(); paint(true); };
    const pause = btn('Pause', 'outline', () => { if (ch.end) { ch.left = ch.end - Date.now(); ch.end = null; } else { ch.end = Date.now() + ch.left; } store2(); paint(true); }); pause.classList.add('chrono-pause');
    const prev = btn('‹ Précédent', 'outline', () => go(-1)), next = btn('Suivant ›', 'primary', () => go(1)); prev.classList.add('chrono-prev'); next.classList.add('chrono-go');
    const plus = btn('+1 min', 'outline', () => { if (left() < 0) { ch.left = 60e3; if (ch.end) ch.end = Date.now() + 60e3; } else if (ch.end) ch.end += 60e3; else ch.left += 60e3; warned = {}; store2(); paint(); });
    const close = btn('Réduire', 'ghost', () => shut(back)); close.title = 'Le chrono continue ; tu le retrouves dans Séances';
    const stop = btn('Arrêter', 'ghost', async () => { if (await window.RugbyDialog.confirm('Arrêter le chrono de cette séance ?', { ok: 'Arrêter' })) { ch = null; store2(); shut(back); } });
    screen_.querySelector('.chrono-btns').append(prev, pause, plus, next);
    const foot = el('div', 'chrono-foot'); foot.append(close, stop); screen_.appendChild(foot);
    screen_.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); shut(back); }
      else if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Tab') { const f = [...screen_.querySelectorAll('button:not(:disabled)')], k = f.indexOf(document.activeElement); if (e.shiftKey ? k <= 0 : k === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); } }
    });
    document.body.appendChild(screen_); paint(true); next.focus({ preventScroll: true });
    clearInterval(tick); tick = setInterval(paint, 250); keepAwake();
  }
  function shut(back) {
    if (screen_) { screen_.remove(); screen_ = null; }
    if (wake) { wake.release().catch(() => {}); wake = null; }
    if (!ch) clearInterval(tick);
    if (back && back.isConnected) back.focus({ preventScroll: true });
    if (E.currentView() === 'seances' && !location.hash.split('/')[2]) render(document.getElementById('hub-seances'));
  }
  function chronoEnd() { const late = Math.round((Date.now() - ch.began) / 60e3); ch = null; store2(); shut(); E.toast(`Séance terminée : ${late} min au total. Bien joué !`); }
  function paint(full) {
    if (!ch) return;
    const ms = left(), b = ch.blocks[ch.i], all = b.min * 60e3;
    // Alertes : une minute avant la fin (exercices de plus de 2 min), puis à la fin ; elles partent aussi écran réduit
    if (ch.end) {
      if (ms <= 60e3 && ms > 55e3 && b.min > 2 && !warned.one) { warned.one = true; beep(1); }
      if (ms <= 0 && ms > -5e3 && !warned.end) { warned.end = true; beep(3); }
    }
    if (!screen_) return;
    const $ = q => screen_.querySelector(q);
    if (full === true) {
      const n = ch.blocks[ch.i + 1];
      $('.chrono-pos').textContent = `${ch.i + 1} / ${ch.blocks.length}`;
      $('.chrono-dots').replaceChildren(...ch.blocks.map((x, i) => { const d = el('i', i < ch.i ? 'done' : i === ch.i ? 'on' : ''); d.style.flexGrow = x.min; return d; }));
      $('.chrono-kind').textContent = KINDS[b.kind] || ''; $('h2').textContent = b.title || 'Exercice';
      $('.chrono-notes').textContent = b.notes || ''; $('.chrono-gear').textContent = b.gear || '';
      $('.chrono-next').innerHTML = n ? `<span>Ensuite</span> <strong>${esc(n.title || 'Exercice')}</strong> · ${n.min} min${n.gear ? `<small>${esc(n.gear)}</small>` : ''}` : '<span>Dernier exercice</span>';
      $('.chrono-prev').disabled = !ch.i; $('.chrono-go').textContent = n ? 'Suivant ›' : 'Terminer';
      $('.chrono-pause').textContent = ch.end ? 'Pause' : 'Reprendre';
      screen_.classList.toggle('paused', !ch.end);
    }
    $('.chrono-time').textContent = mmss(ms);
    $('.chrono-prog i').style.width = Math.max(0, Math.min(100, 100 - 100 * ms / all)) + '%';
    screen_.classList.toggle('soon', ms <= 60e3 && ms > 0); screen_.classList.toggle('late', ms <= 0);
    const rest = Math.max(0, ms) + ch.blocks.slice(ch.i + 1).reduce((t, x) => t + x.min * 60e3, 0);
    $('.chrono-end').textContent = `Fin vers ${AG().time(Date.now() + rest)}`;
  }
  function resumeCard() {
    const c = saved(); if (!c) return null;
    const box = el('div', 'kid-nudge', `<span>Chrono en cours : <strong>${esc(c.title)}</strong> (${c.i + 1}/${c.blocks.length})</span>`);
    box.appendChild(btn('Reprendre', 'primary small', () => chronoOpen(saved() || c)));
    return box;
  }

  window.RugbySeances = { render, forEvent, upcoming, prepare: ev => start(ev), open };
})();
