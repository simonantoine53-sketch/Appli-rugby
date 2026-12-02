/* Stats de match (fiche des coachs) : par joueur (temps de jeu, plaquages réussis / ratés / aidés, ballons perdus et
   récupérés, franchissements, fautes, essais, transformations, pénalités, drops, cartons) et pour l'équipe (touche, mêlée).
   Le staff saisit en direct (on choisit l'action, puis on touche le joueur : +1) ou dans le tableau, après coup.
   Toute l'équipe voit le tableau du match et le cumul de la saison (onglet Équipe › Stats). Table match_stats. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const E = window.RugbyEditor;
  const A = window.RugbyAccount;
  if (!A || !A.isActive()) { window.RugbyMatchStats = { open: () => {}, seasonBlock: async () => null, playerBlock: async () => null, has: async () => false }; return; }
  const sb = A.sb;
  const track = (name, props) => { if (window.RugbyTrack) window.RugbyTrack.track(name, props); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls); b.type = 'button'; b.textContent = label; b.onclick = e => { e.stopPropagation(); fn(b); }; return b; };

  // [clé, titre de colonne, nom de l'action]
  const STATS = [
    ['minutes', 'Temps', 'Temps de jeu (min)'],
    ['tk_ok', 'Plaq. ✓', 'Plaquage réussi'],
    ['tk_ko', 'Plaq. ✗', 'Plaquage raté'],
    ['tk_help', 'Aidé', 'Plaquage aidé'],
    ['lost', 'Perdu', 'Ballon perdu'],
    ['rec', 'Récup.', 'Ballon récupéré'],
    ['breaks', 'Franch.', 'Franchissement'],
    ['fouls', 'Faute', 'Faute'],
    ['tries', 'Essai', 'Essai'],
    ['conv', 'Transfo', 'Transformation'],
    ['pen', 'Pénal.', 'Pénalité'],
    ['drop', 'Drop', 'Drop'],
    ['yellow', 'Jaune', 'Carton jaune'],
    ['red', 'Rouge', 'Carton rouge']
  ];
  const LIVE = STATS.filter(s => s[0] !== 'minutes');
  const KEYS = STATS.map(s => s[0]);
  const PHASES = [['touche', 'Touche'], ['melee', 'Mêlée']];
  const PHASE_KEYS = [['won', 'Gagnée'], ['lost', 'Perdue'], ['stolen', 'Volée'], ['opp', 'Faute adv.']];
  const points = p => 5 * (p.tries || 0) + 2 * (p.conv || 0) + 3 * (p.pen || 0) + 3 * (p.drop || 0);
  const tackleRate = (ok, ko) => (ok + ko ? Math.round(100 * ok / (ok + ko)) + ' %' : '—');
  const keyOf = (userId, name) => userId || 'n:' + String(name || '').trim().toLowerCase();

  function norm(data) {
    const d = Object.assign({ players: [], team: {} }, data || {});
    d.players = (d.players || []).map(p => { const x = Object.assign({ key: keyOf(p.user_id, p.name), user_id: null, name: '', num: null }, p); KEYS.forEach(k => { x[k] = +x[k] || 0; }); return x; });
    PHASES.forEach(([k]) => { d.team[k] = Object.assign({ won: 0, lost: 0, stolen: 0, opp: 0 }, d.team[k] || {}); });
    return d;
  }

  /** Joueurs proposés pour un match sans stats : la compo (feuille de match), sinon les joueurs « Présent ». */
  async function defaultPlayers(ev) {
    const [{ data: sheet }, { data: yes }, members] = await Promise.all([
      sb.from('match_sheets').select('data').eq('event_id', ev.id).maybeSingle(),
      sb.from('event_responses').select('user_id').eq('event_id', ev.id).eq('status', 'yes'),
      teamPlayers(ev.team_id)
    ]);
    const out = [], seen = new Set();
    const squads = sheet && sheet.data && sheet.data.squads ? Object.values(sheet.data.squads) : [];
    squads.forEach(list => (Array.isArray(list) ? list : []).forEach((p, i) => {
      if (!p || !String(p.name || '').trim()) return;
      const k = keyOf(p.user_id, p.name); if (seen.has(k)) return; seen.add(k);
      out.push({ key: k, user_id: p.user_id || null, name: p.name.trim(), num: i + 1 });
    }));
    if (!out.length) (yes || []).forEach(r => {
      const m = members.find(x => x.id === r.user_id); if (!m) return;
      out.push({ key: m.id, user_id: m.id, name: m.name, num: null });
    });
    return out;
  }
  async function teamPlayers(teamId) {
    const { data } = await sb.from('team_members').select('user_id, role, plays, profiles!team_members_user_profile_fk(display_name)').eq('team_id', teamId).eq('status', 'active');
    return (data || []).filter(m => m.role === 'player' || m.plays).map(m => ({ id: m.user_id, name: (m.profiles && m.profiles.display_name) || 'Joueur' })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /* ---------- Fenêtre « Stats du match » ---------- */
  let cur = null;   // { ev, staff, data, mode, action, undo: [], timer, saving }
  async function open(ev) {
    const staff = A.isStaff();
    cur = { ev, staff, data: null, mode: staff ? 'live' : 'table', action: 'tk_ok', undo: [], timer: null };
    $('#mstats-title').textContent = `Stats · ${ev.home === false ? 'À' : 'Contre'} ${ev.opponent || 'adversaire'}`;
    const body = $('#mstats-body'); body.replaceChildren(el('p', 'muted', 'Chargement…'));
    const st = $('#mstats-state'); st.className = 'mstats-state'; st.removeAttribute('title'); st.removeAttribute('aria-label');
    E.openModal('modal-match-stats');
    track('match_stats_open', { staff });
    const { data: row, error } = await sb.from('match_stats').select('data').eq('event_id', ev.id).maybeSingle();
    if (error) { body.replaceChildren(el('p', 'form-error', A.errMsg(error))); return; }
    cur.data = norm(row && row.data);
    cur.exists = !!row;
    if (!cur.data.players.length && staff) cur.data.players = norm({ players: await defaultPlayers(ev) }).players;
    draw();
  }

  /** Pastille d'état dans l'en-tête : rond qui tourne, coche verte, ou alerte (le détail au survol et pour les lecteurs d'écran). */
  function setState(state, detail) {
    const s = $('#mstats-state');
    s.className = 'mstats-state ' + state;
    const label = state === 'saving' ? 'Enregistrement…' : state === 'saved' ? 'Enregistré' : detail || 'Non enregistré';
    s.title = label; s.setAttribute('aria-label', label);
  }
  function save() {
    if (!cur || !cur.staff) return;
    clearTimeout(cur.timer);
    const c = cur;
    setState('saving');
    c.timer = setTimeout(async () => {
      if (window.RugbyDemo && window.RugbyDemo.isOn()) { setState('error', 'Mode démo : rien n’est enregistré'); return; }
      const { error } = await sb.from('match_stats').upsert({ event_id: c.ev.id, team_id: c.ev.team_id, data: c.data });
      if (c !== cur) return;
      setState(error ? 'error' : 'saved', error ? 'Non enregistré : ' + A.errMsg(error) : '');
      if (error) E.toast('Stats non enregistrées : ' + A.errMsg(error));
      if (!error) c.exists = true;
    }, 700);
  }

  function draw() {
    const body = $('#mstats-body'); body.replaceChildren();
    const d = cur.data;
    const tabs = el('div', 'tabs small mstats-tabs');
    (cur.staff ? [['live', 'En direct'], ['table', 'Tableau'], ['team', 'Équipe']] : [['table', 'Joueurs'], ['team', 'Équipe']]).forEach(([id, l]) => {
      const b = el('button', 'tab' + (cur.mode === id ? ' active' : '')); b.type = 'button'; b.textContent = l;
      b.onclick = () => { cur.mode = id; draw(); };
      tabs.appendChild(b);
    });
    body.appendChild(tabs);
    if (!d.players.length && !cur.staff) { body.appendChild(el('p', 'muted', 'Les stats de ce match n’ont pas encore été saisies.')); return; }
    body.appendChild(summary(d));
    if (cur.mode === 'live') drawLive(body);
    else if (cur.mode === 'team') drawTeam(body);
    else drawTable(body);
    if (cur.staff) {
      const add = el('div', 'mstats-add');
      add.appendChild(btn('+ Ajouter un joueur', 'outline small', () => addPlayer()));
      body.appendChild(add);
    }
  }

  /** Bandeau : points marqués, plaquages réussis, essais. */
  function summary(d) {
    const sum = k => d.players.reduce((n, p) => n + (p[k] || 0), 0);
    const ok = sum('tk_ok'), ko = sum('tk_ko');
    return el('div', 'mstats-summary', [
      ['Points', d.players.reduce((n, p) => n + points(p), 0)], ['Plaquages', `${ok}/${ok + ko}`], ['Réussite', tackleRate(ok, ko)],
      ['Essais', sum('tries')], ['Fautes', sum('fouls')]
    ].map(([l, v]) => `<div><strong>${v}</strong><span>${l}</span></div>`).join(''));
  }

  // Actions de la saisie en direct, rangées par famille
  const GROUPS = [
    ['Défense', ['tk_ok', 'tk_ko', 'tk_help']],
    ['Ballon', ['lost', 'rec', 'breaks']],
    ['Points', ['tries', 'conv', 'pen', 'drop']],
    ['Discipline', ['fouls', 'yellow', 'red']]
  ];
  const statLabel = k => (STATS.find(s => s[0] === k) || [])[2] || k;
  const firstName = name => { const w = String(name || '').trim().split(/\s+/); return w[0] + (w[1] ? ' ' + w[1].charAt(0) + '.' : ''); };
  const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(w => w.charAt(0).toUpperCase()).join('');

  function drawLive(body) {
    const d = cur.data;
    // Dernière action, avec « Annuler » juste à côté
    const last = cur.undo[cur.undo.length - 1];
    const lastP = last && d.players.find(x => x.key === last.key);
    const bar = el('div', 'mstats-last' + (last ? '' : ' empty'));
    bar.appendChild(el('span', '', last && lastP ? `Dernière action : <strong>${esc(statLabel(last.stat))}</strong> · ${esc(firstName(lastP.name))} (${lastP[last.stat]})` : 'Choisis une action, puis touche le joueur : +1.'));
    if (last) bar.appendChild(btn('Annuler', 'outline small', () => {
      const u = cur.undo.pop(); if (!u) return;
      const p = d.players.find(x => x.key === u.key); if (p && p[u.stat] > 0) p[u.stat]--;
      save(); draw();
    }));
    body.appendChild(bar);

    body.appendChild(el('h4', 'mstats-step', '<span>1</span> L’action'));
    const groups = el('div', 'mstats-groups');
    GROUPS.forEach(([title, keys]) => {
      const g = el('div', 'mstats-group');
      g.appendChild(el('span', 'mstats-group-title', title));
      const row = el('div', 'mstats-actions');
      keys.forEach(k => {
        const b = el('button', 'chip' + (cur.action === k ? ' on' : '')); b.type = 'button'; b.textContent = statLabel(k);
        b.setAttribute('aria-pressed', String(cur.action === k));
        b.onclick = () => { cur.action = k; draw(); };
        row.appendChild(b);
      });
      g.appendChild(row);
      groups.appendChild(g);
    });
    body.appendChild(groups);

    body.appendChild(el('h4', 'mstats-step', `<span>2</span> Le joueur <small class="muted">+1 ${esc(statLabel(cur.action).toLowerCase())}</small>`));
    const grid = el('div', 'mstats-players');
    d.players.slice().sort((a, b) => (a.num || 99) - (b.num || 99)).forEach(p => {
      const b = el('button', 'mstats-player'); b.type = 'button';
      const n = p[cur.action] || 0;
      b.innerHTML = `<span class="mstats-big">${p.num || esc(initials(p.name))}</span><span class="mstats-pname">${esc(firstName(p.name))}</span>${n ? `<span class="mstats-count">${n}</span>` : ''}`;
      b.setAttribute('aria-label', `${p.name} : ${statLabel(cur.action)}, ${n} (ajouter 1)`);
      b.onclick = () => {
        p[cur.action] = (p[cur.action] || 0) + 1;
        cur.undo.push({ key: p.key, stat: cur.action });
        save(); draw();
        const again = [...document.querySelectorAll('.mstats-player')].find(x => x.getAttribute('aria-label').startsWith(p.name + ' :'));
        if (again) again.classList.add('flash');
      };
      grid.appendChild(b);
    });
    body.appendChild(grid);
    body.appendChild(el('p', 'help mstats-help', 'Touche et mêlée : onglet Équipe. Temps de jeu et corrections : onglet Tableau.'));
  }

  function drawTable(body) {
    const d = cur.data, edit = cur.staff;
    const wrap = el('div', 'mstats-scroll');
    const t = el('table', 'mstats-table');
    t.appendChild(el('thead', '', `<tr><th class="mstats-sticky">Joueur</th>${STATS.map(([k, h, l]) => `<th title="${esc(l)}">${h}</th>`).join('')}<th title="Plaquages réussis">%</th><th title="Points marqués">Pts</th>${edit ? '<th></th>' : ''}</tr>`));
    const tb = el('tbody');
    d.players.forEach(p => {
      const tr = el('tr');
      tr.appendChild(el('th', 'mstats-sticky', `${p.num ? `<span class="mstats-num">${p.num}</span>` : ''}${esc(p.name)}`));
      KEYS.forEach(k => {
        const td = el('td');
        if (edit) {
          const i = el('input'); i.type = 'number'; i.min = '0'; i.max = k === 'minutes' ? '120' : '99'; i.inputMode = 'numeric'; i.value = p[k] || '';
          i.setAttribute('aria-label', `${(STATS.find(s => s[0] === k) || [])[2]} · ${p.name}`);
          i.onchange = () => { p[k] = Math.max(0, Math.min(+i.max, Math.round(+i.value || 0))); i.value = p[k] || ''; save(); refreshTotals(); };
          td.appendChild(i);
        } else td.textContent = p[k] || '';
        tr.appendChild(td);
      });
      tr.appendChild(el('td', 'mstats-rate', tackleRate(p.tk_ok, p.tk_ko)));
      tr.appendChild(el('td', 'mstats-pts', String(points(p) || '')));
      if (edit) {
        const td = el('td');
        td.appendChild(btn('✕', 'ghost small icon-only', async () => {
          if (!await window.RugbyDialog.confirm(`Retirer ${p.name} des stats de ce match ?`, { title: 'Retirer le joueur', ok: 'Retirer' })) return;
          d.players = d.players.filter(x => x.key !== p.key); save(); draw();
        }));
        td.lastChild.setAttribute('aria-label', 'Retirer ' + p.name);
        tr.appendChild(td);
      }
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    const tf = el('tfoot'); t.appendChild(tf);
    const refreshTotals = () => {
      const sum = k => d.players.reduce((n, p) => n + (p[k] || 0), 0);
      tf.innerHTML = `<tr><th class="mstats-sticky">Total</th>${KEYS.map(k => `<td>${k === 'minutes' ? '' : sum(k) || ''}</td>`).join('')}<td>${tackleRate(sum('tk_ok'), sum('tk_ko'))}</td><td>${d.players.reduce((n, p) => n + points(p), 0) || ''}</td>${edit ? '<td></td>' : ''}</tr>`;
      const s = body.querySelector('.mstats-summary'); if (s) s.replaceWith(summary(d));
    };
    refreshTotals();
    wrap.appendChild(t);
    body.appendChild(wrap);
  }

  function drawTeam(body) {
    const d = cur.data, edit = cur.staff;
    const grid = el('div', 'mstats-phases');
    PHASES.forEach(([k, label]) => {
      const box = el('div', 'mstats-phase');
      box.appendChild(el('h4', '', label));
      const note = el('p', 'muted small');
      const ratio = () => { const t = d.team[k], own = t.won + t.lost; note.textContent = own ? `Sur nos lancers : ${t.won}/${own} gagnées (${Math.round(100 * t.won / own)} %)` : 'Pas encore de lancer.'; };
      PHASE_KEYS.forEach(([pk, pl]) => {
        const row = el('div', 'mstats-phase-row');
        row.appendChild(el('span', '', pl));
        const v = el('strong', '', String(d.team[k][pk] || 0));
        if (edit) {
          row.appendChild(btn('−', 'ghost small icon-only mstats-minus', () => { if (d.team[k][pk] > 0) { d.team[k][pk]--; v.textContent = d.team[k][pk]; ratio(); save(); } }));
          row.lastChild.setAttribute('aria-label', `${label} ${pl.toLowerCase()} : moins 1`);
          row.appendChild(v);
          row.appendChild(btn('+', 'primary small icon-only', () => { d.team[k][pk]++; v.textContent = d.team[k][pk]; ratio(); save(); }));
          row.lastChild.setAttribute('aria-label', `${label} ${pl.toLowerCase()} : plus 1`);
        } else row.appendChild(v);
        box.appendChild(row);
      });
      ratio(); box.appendChild(note);
      grid.appendChild(box);
    });
    body.appendChild(grid);
  }

  async function addPlayer() {
    const d = cur.data;
    const members = (await teamPlayers(cur.ev.team_id)).filter(m => !d.players.some(p => p.user_id === m.id));
    const choices = members.map(m => ({ value: m.id, label: m.name })).concat([{ value: '__name', label: 'Un joueur sans compte (nom à taper)' }]);
    const v = await window.RugbyDialog.choose('Ajouter un joueur', 'Qui ajouter aux stats de ce match ?', choices);
    if (!v) return;
    if (v === '__name') {
      const name = await window.RugbyDialog.prompt('Nom du joueur', '', { title: 'Ajouter un joueur', maxLength: 60 });
      if (!name || !name.trim()) return;
      d.players.push(norm({ players: [{ user_id: null, name: name.trim() }] }).players[0]);
    } else {
      const m = members.find(x => x.id === v);
      d.players.push(norm({ players: [{ user_id: m.id, name: m.name }] }).players[0]);
    }
    save(); draw();
  }

  /* ---------- Cumul de la saison ---------- */
  async function season(teamId) {
    const { data: start } = await sb.rpc('season_start_of', { p_team: teamId });
    const { data: evs } = await sb.from('team_events').select('id, starts_at').eq('team_id', teamId).eq('kind', 'match').eq('cancelled', false).gte('starts_at', start || '1970-01-01').lte('starts_at', new Date().toISOString());
    const ids = (evs || []).map(e => e.id);
    if (!ids.length) return { matches: 0, players: [] };
    const { data: rows } = await sb.from('match_stats').select('event_id, data').in('event_id', ids);
    const by = {};
    (rows || []).forEach(r => norm(r.data).players.forEach(p => {
      const t = by[p.key] || (by[p.key] = Object.assign({ key: p.key, user_id: p.user_id, name: p.name, played: 0 }, Object.fromEntries(KEYS.map(k => [k, 0]))));
      KEYS.forEach(k => { t[k] += p[k] || 0; });
      if (p.minutes > 0 || KEYS.some(k => k !== 'minutes' && p[k] > 0)) t.played++;
    }));
    return { matches: (rows || []).length, players: Object.values(by).filter(p => p.played > 0).sort((a, b) => points(b) - points(a) || b.tk_ok - a.tk_ok || a.name.localeCompare(b.name)) };
  }
  /** Onglet Équipe › Stats : tableau de la saison (toute l'équipe le voit). */
  async function seasonBlock(teamId) {
    let s;
    try { s = await season(teamId); } catch (e) { return null; }
    const box = el('div', 'mstats-season');
    box.appendChild(el('h3', 'club-h3', `Stats de match · saison <span class="muted">${s.matches} match${s.matches > 1 ? 's' : ''}</span>`));
    if (!s.players.length) { box.appendChild(el('p', 'muted', 'Pas encore de stats de match. Le staff les saisit depuis la fiche d’un match (Agenda › le match › Stats du match).')); return box; }
    const cols = [['played', 'Matchs'], ['minutes', 'Min.'], ['tries', 'Essais'], ['pts', 'Pts'], ['tk_ok', 'Plaq. ✓'], ['tk_ko', 'Plaq. ✗'], ['rate', '%'], ['tk_help', 'Aidé'], ['breaks', 'Franch.'], ['rec', 'Récup.'], ['lost', 'Perdu'], ['fouls', 'Faute'], ['yellow', 'Jaune'], ['red', 'Rouge']];
    const wrap = el('div', 'mstats-scroll');
    const t = el('table', 'mstats-table');
    t.appendChild(el('thead', '', `<tr><th class="mstats-sticky">Joueur</th>${cols.map(c => `<th>${c[1]}</th>`).join('')}</tr>`));
    const me = A.user() && A.user().id;
    t.appendChild(el('tbody', '', s.players.map(p => `<tr${p.user_id && p.user_id === me ? ' class="mstats-me"' : ''}><th class="mstats-sticky">${esc(p.name)}</th>${cols.map(([k]) => `<td>${k === 'pts' ? points(p) || '' : k === 'rate' ? tackleRate(p.tk_ok, p.tk_ko) : p[k] || ''}</td>`).join('')}</tr>`).join('')));
    wrap.appendChild(t);
    box.appendChild(wrap);
    return box;
  }
  /** Fiche d'un membre : ses stats de match sur la saison (null si aucune). */
  async function playerBlock(teamId, userId) {
    let s;
    try { s = await season(teamId); } catch (e) { return null; }
    const p = s.players.find(x => x.user_id === userId);
    if (!p) return null;
    const c = el('div', 'st-card');
    c.appendChild(el('div', 'facts-title', 'Stats de match cette saison'));
    c.appendChild(el('dl', 'member-facts', [['Matchs', p.played], ['Essais', p.tries], ['Points', points(p)], ['Plaquages', `${p.tk_ok}/${p.tk_ok + p.tk_ko} (${tackleRate(p.tk_ok, p.tk_ko)})`], ['Franchissements', p.breaks], ['Ballons récupérés', p.rec]]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')));
    return c;
  }
  /** Le match a-t-il des stats ? (bouton « Voir les stats » pour les joueurs) */
  async function has(eventId) {
    const { data } = await sb.from('match_stats').select('event_id').eq('event_id', eventId).maybeSingle();
    return !!data;
  }

  window.RugbyMatchStats = { open, seasonBlock, playerBlock, has };
})();
