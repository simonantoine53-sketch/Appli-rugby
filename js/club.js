/* Vie du club : programme de tout le club (matchs et entraînements de toutes les équipes + événements du club)
   et événements du club (soirée, tournoi, réunion…) créés par le bureau. Visible par les membres du club seulement
   (fonction club_program de la base). Onglet « Le club » de l'Agenda, et carte « Ce week-end au club » sur l'accueil. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const E = window.RugbyEditor;
  const A = window.RugbyAccount;
  if (!A || !A.isActive()) { window.RugbyClub = { render: () => {}, homeCard: async () => null, upcoming: async () => [], card: () => null, openForm: () => {} }; return; }
  const sb = A.sb;
  const track = (name, props) => { if (window.RugbyTrack) window.RugbyTrack.track(name, props); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const linkify = s => esc(s).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)»]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls); b.textContent = label; b.onclick = e => { e.stopPropagation(); fn(b); }; return b; };

  const time = d => { d = new Date(d); return `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}`; };
  const dayLong = d => { const s = new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return s.charAt(0).toUpperCase() + s.slice(1); };
  const dayKey = d => new Date(d).toDateString();
  const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const toInputDate = d => { d = new Date(d); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const toInputTime = d => { d = new Date(d); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  /** Le week-end du club : du vendredi au dimanche soir ; du lundi au jeudi, celui qui arrive. */
  function weekend(now) {
    const d = startOfDay(now || new Date()), day = d.getDay();   // 0 dimanche … 6 samedi
    const back = day === 0 ? 2 : day === 6 ? 1 : day === 5 ? 0 : -(5 - day);
    const from = new Date(d); from.setDate(d.getDate() - back);
    const to = new Date(from); to.setDate(from.getDate() + 3);
    return { from, to };
  }

  const CLUB_KIND = { soiree: 'Soirée', tournoi: 'Tournoi', reunion: 'Réunion', autre: 'Club' };
  const AUDIENCE = { bureau: 'bureau', staff: 'coachs et staff', joueurs: 'joueurs', parents: 'parents' };
  const TEAM_KIND = { match: 'Match', training: 'Entraînement', other: 'Rendez-vous' };
  const title = ev => ev.source === 'club' ? ev.title
    : ev.kind === 'match' ? `${ev.home === false ? 'À' : 'Contre'} ${ev.opponent || 'adversaire à définir'}`
    : ev.kind === 'training' ? (ev.title && ev.title !== 'Entraînement' ? ev.title : 'Entraînement') : ev.title;
  const isClubAdmin = clubId => !!(A.isClubAdmin && A.isClubAdmin(clubId));

  /** Programme du club entre deux dates : [{ source: 'team' | 'club', … }], trié par heure. */
  async function program(clubId, from, to) {
    const { data, error } = await sb.rpc('club_program', { p_club: clubId, p_from: from.toISOString(), p_to: to.toISOString() });
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map(ev => Object.assign({ club_id: clubId }, ev));   // club_id : droits du bureau sur ses événements
  }
  /** Événements du club à venir (pour l'agenda de l'équipe). */
  async function upcoming(clubId, limit) {
    const { data } = await sb.from('club_events').select('*').eq('club_id', clubId).gte('starts_at', new Date(Date.now() - 3 * 3600e3).toISOString()).order('starts_at').limit(limit || 20);
    return (data || []).map(e => Object.assign({ source: 'club' }, e));
  }

  /** Une ligne du programme ; refresh : après une modification par le bureau. */
  function card(ev, refresh) {
    const club = ev.source === 'club';
    const mine = club ? null : A.teams().find(t => t.id === ev.team_id);
    const c = el('div', 'ev-card club-ev' + (club ? ' is-club' : '') + (ev.cancelled ? ' cancelled' : '') + (mine ? ' is-mine' : ''));
    const d = new Date(ev.starts_at);
    c.appendChild(el('div', 'ev-date ' + (club ? 'club' : ev.kind), `<span>${d.toLocaleDateString('fr-FR', { weekday: 'short' })}</span><strong>${d.getDate()}</strong><span>${d.toLocaleDateString('fr-FR', { month: 'short' })}</span>`));
    const body = el('div', 'ev-body');
    const tag = club ? `<span class="ev-kind club">${CLUB_KIND[ev.kind] || 'Club'}</span>` : `<span class="ev-kind ${ev.kind}">${TEAM_KIND[ev.kind]}</span><span class="club-team">${esc(ev.team_name || '')}</span>`;
    const hours = time(ev.starts_at) + (ev.ends_at ? ' – ' + time(ev.ends_at) : '');
    body.appendChild(el('div', 'ev-meta', `${tag}<span>${hours}</span>${ev.cancelled ? '<span class="ev-cancel">Annulé</span>' : ''}`));
    body.appendChild(el('div', 'ev-title', esc(title(ev))));
    if (ev.location) body.appendChild(el('div', 'ev-place', esc(ev.location)));
    if (club && ev.audience && ev.audience.length) body.appendChild(el('div', 'club-audience', 'Visible : ' + ev.audience.map(a => AUDIENCE[a] || a).join(', ')));
    if (club && ev.notes) body.appendChild(el('p', 'ev-notes', linkify(ev.notes)));
    if (club && ev.rsvp && !ev.cancelled) { const box = el('div', 'club-rsvp'); body.appendChild(box); rsvpBlock(ev, box); }
    if (club && ev.club_id && isClubAdmin(ev.club_id)) {
      const acts = el('div', 'club-ev-actions');
      acts.appendChild(btn('Modifier', 'outline small', () => openForm(ev.club_id, ev, refresh)));
      acts.appendChild(btn('Supprimer', 'outline small danger', async () => {
        if (!await window.RugbyDialog.confirm(`Supprimer « ${ev.title} » ? Il disparaît de l’agenda de tout le club.`, { title: 'Supprimer l’événement', ok: 'Supprimer', danger: true })) return;
        const { error } = await sb.from('club_events').delete().eq('id', ev.id);
        if (error) return E.toast(A.errMsg(error));
        E.toast('Événement supprimé.'); track('club_event_delete'); if (refresh) refresh();
      }));
      body.appendChild(acts);
    }
    c.appendChild(body);
    // Un événement de son équipe s'ouvre dans l'agenda de l'équipe (réponse, qui vient) ; ceux des autres équipes se lisent ici
    if (mine) {
      c.classList.add('clickable');
      c.onclick = () => { A.selectTeam(A.teamKey(mine)); E.go('agenda', ev.id); };
    }
    return c;
  }

  /* ---------- « Qui sera là ? » sur un événement du club ---------- */
  let authId = null;
  const myId = async () => authId || (authId = ((await sb.auth.getUser()).data.user || {}).id);
  const RSVP = [['yes', 'Présent'], ['maybe', 'Peut-être'], ['no', 'Absent']];
  async function rsvpBlock(ev, box) {
    const [me, { data: rows }] = await Promise.all([myId(), sb.rpc('club_event_who', { p_event: ev.id })]);
    const all = rows || [];
    const mine = (all.find(r => r.user_id === me) || {}).status;
    box.replaceChildren();
    box.appendChild(el('div', 'club-rsvp-q', 'Tu seras là ?'));
    const row = el('div', 'rsvp');
    RSVP.forEach(([s, l]) => {
      const b = btn(l, 'rsvp-btn ' + s, async () => {
        if (window.RugbyDemo && window.RugbyDemo.isOn()) return E.toast('Mode démo : rien n’est enregistré.');
        const { error } = mine === s
          ? await sb.from('club_event_responses').delete().eq('event_id', ev.id).eq('user_id', me)
          : await sb.from('club_event_responses').upsert({ event_id: ev.id, user_id: me, status: s, updated_at: new Date().toISOString() });
        if (error) return E.toast(A.errMsg(error));
        track('club_rsvp', { status: mine === s ? 'none' : s });
        E.toast(mine === s ? 'Réponse retirée.' : `Réponse envoyée : ${l.toLowerCase()}.`);
        rsvpBlock(ev, box);
      });
      b.setAttribute('aria-pressed', String(mine === s));
      row.appendChild(b);
    });
    box.appendChild(row);
    const by = s => all.filter(r => r.status === s);
    const n = { yes: by('yes').length, maybe: by('maybe').length, no: by('no').length };
    if (!all.length) { box.appendChild(el('p', 'muted small club-rsvp-count', 'Personne n’a encore répondu.')); return; }
    const det = el('details', 'club-rsvp-who');
    det.appendChild(el('summary', '', `<span class="y">${n.yes} présent${n.yes > 1 ? 's' : ''}</span>${n.maybe ? ` · <span class="m">${n.maybe} peut-être</span>` : ''}${n.no ? ` · <span class="n">${n.no} absent${n.no > 1 ? 's' : ''}</span>` : ''} <span class="muted">· voir qui</span>`));
    RSVP.forEach(([s, l]) => {
      const people = by(s).map(r => r.display_name || 'Membre').sort((a, b) => a.localeCompare(b));
      if (people.length) det.appendChild(el('p', 'small', `<strong>${l} :</strong> ${people.map(esc).join(', ')}`));
    });
    box.appendChild(det);
  }

  function list(root, evs, refresh, empty) {
    if (!evs.length) { root.appendChild(el('p', 'muted club-empty', empty)); return; }
    let last = '';
    evs.forEach(ev => {
      const k = dayKey(ev.starts_at);
      if (k !== last) { root.appendChild(el('h4', 'home-h4 agenda-week', dayLong(ev.starts_at))); last = k; }
      root.appendChild(card(ev, refresh));
    });
  }

  /** Onglet « Le club » de l'Agenda : ce week-end, puis les 4 semaines suivantes. */
  let seq = 0;
  async function render(root, team) {
    const my = ++seq;
    const redraw = () => render(root, team);
    root.replaceChildren(el('p', 'muted', 'Chargement…'));
    const w = weekend();
    const later = new Date(w.to); later.setDate(later.getDate() + 28);
    let evs;
    try { evs = await program(team.club_id, startOfDay(new Date()), later); }
    catch (error) {
      if (my !== seq) return;
      root.replaceChildren(window.RugbyOffline && window.RugbyOffline.isNetwork(error) ? window.RugbyOffline.card(redraw) : el('p', 'library-empty', 'Erreur : ' + esc(A.errMsg(error))));
      return;
    }
    if (my !== seq) return;
    root.replaceChildren();
    track('club_program');
    const inWeekend = ev => new Date(ev.starts_at) < w.to && new Date(ev.ends_at || ev.starts_at) >= w.from;
    const before = evs.filter(ev => !inWeekend(ev) && new Date(ev.starts_at) < w.from);   // du lundi au jeudi
    const rest = evs.filter(ev => !inWeekend(ev) && new Date(ev.starts_at) >= w.to);
    const range = `${w.from.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} – ${new Date(w.to - 864e5).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`;
    if (before.length) { root.appendChild(el('h3', 'club-h3', 'Cette semaine')); list(root, before, redraw, ''); }
    root.appendChild(el('h3', 'club-h3', `Ce week-end au club <span class="muted">${range}</span>`));
    list(root, evs.filter(inWeekend), redraw, 'Rien de prévu ce week-end pour l’instant.');
    root.appendChild(el('h3', 'club-h3', 'Les semaines suivantes'));
    list(root, rest, redraw, 'Rien d’autre de prévu dans le mois.');
  }

  /** Accueil : « Ce week-end au club », seulement s'il se passe quelque chose ailleurs que dans son équipe. */
  async function homeCard(team) {
    if (!team || !team.club_id) return null;
    const w = weekend();
    let evs;
    try { evs = await program(team.club_id, new Date(Math.max(Date.now() - 3 * 3600e3, w.from)), w.to); } catch (e) { return null; }
    evs = evs.filter(ev => !ev.cancelled);
    if (!evs.length || evs.every(ev => ev.team_id === team.id)) return null;
    const box = el('div', 'home-card club-home');
    box.appendChild(el('div', 'todo-head', 'Ce week-end au club'));
    const ul = el('ul', 'club-home-list');
    evs.slice(0, 6).forEach(ev => {
      const d = new Date(ev.starts_at);
      const who = ev.source === 'club' ? `<span class="ev-kind club">${CLUB_KIND[ev.kind] || 'Club'}</span>` : `<span class="club-team">${esc(ev.team_name || '')}</span>`;
      ul.appendChild(el('li', '', `<span class="club-home-when">${d.toLocaleDateString('fr-FR', { weekday: 'short' })} ${time(d)}</span>${who}<span class="club-home-what">${esc(title(ev))}</span>`));
    });
    box.appendChild(ul);
    const more = el('button', 'link club-more', evs.length > 6 ? `Voir tout le programme (${evs.length}) ›` : 'Voir le programme du club ›');
    more.type = 'button';
    more.onclick = () => { if (window.RugbyAgenda && window.RugbyAgenda.showClub) window.RugbyAgenda.showClub(); };
    box.appendChild(more);
    return box;
  }

  /* ---------- Création / modification (bureau) ---------- */
  let editing = null, after = null;
  function openForm(clubId, ev, onDone) {
    if (window.RugbyDemo && window.RugbyDemo.isOn()) return E.toast('Mode démo : rien n’est enregistré.');
    editing = { clubId, ev: ev || null }; after = onDone || null;
    $('#club-event-title').textContent = ev ? 'Modifier l’événement du club' : 'Nouvel événement du club';
    const kind = ev ? ev.kind : 'soiree';
    document.querySelectorAll('input[name="ce-kind"]').forEach(r => { r.checked = r.value === kind; });
    const start = ev ? new Date(ev.starts_at) : (() => { const d = weekend().from; d.setDate(d.getDate() + 1); d.setHours(19, 0, 0, 0); return d; })();
    $('#ce-title').value = ev ? ev.title : '';
    $('#ce-date').value = toInputDate(start);
    $('#ce-time').value = toInputTime(start);
    $('#ce-end').value = ev && ev.ends_at ? toInputTime(ev.ends_at) : '';
    $('#ce-location').value = ev ? ev.location || '' : '';
    $('#ce-notes').value = ev ? ev.notes || '' : '';
    $('#ce-rsvp').checked = !!(ev && ev.rsvp);
    const aud = ev && ev.audience && ev.audience.length ? ev.audience : null;
    document.querySelectorAll('input[name="ce-aud"]').forEach(c => { c.checked = aud ? aud.includes(c.value) : c.value === 'all'; });
    $('#ce-error').textContent = '';
    E.openModal('modal-club-event');
  }
  // « Tout le club » ou des publics choisis (cumulables) : cocher l'un décoche l'autre
  document.querySelectorAll('input[name="ce-aud"]').forEach(c => c.addEventListener('change', () => {
    const all = document.querySelector('input[name="ce-aud"][value="all"]'), some = [...document.querySelectorAll('input[name="ce-aud"]:not([value="all"])')];
    if (c === all && all.checked) some.forEach(x => { x.checked = false; });
    else if (c !== all && c.checked) all.checked = false;
    if (!all.checked && !some.some(x => x.checked)) all.checked = true;
  }));
  const form = $('#club-event-form');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    if (!editing) return;
    const err = $('#ce-error'), submit = $('#ce-submit');
    const start = new Date(`${$('#ce-date').value}T${$('#ce-time').value}`);
    if (isNaN(start)) { err.textContent = 'Indique la date et l’heure.'; return; }
    let end = null;
    if ($('#ce-end').value) {
      end = new Date(`${$('#ce-date').value}T${$('#ce-end').value}`);
      if (end < start) end.setDate(end.getDate() + 1);   // fin après minuit
    }
    const row = {
      club_id: editing.clubId,
      kind: (document.querySelector('input[name="ce-kind"]:checked') || {}).value || 'autre',
      title: $('#ce-title').value.trim(),
      starts_at: start.toISOString(), ends_at: end ? end.toISOString() : null,
      location: $('#ce-location').value.trim() || null, notes: $('#ce-notes').value.trim() || null,
      rsvp: $('#ce-rsvp').checked,
      audience: (() => { const a = [...document.querySelectorAll('input[name="ce-aud"]:checked')].map(c => c.value).filter(v => v !== 'all'); return a.length ? a : null; })()
    };
    if (!row.title) { err.textContent = 'Donne un titre à l’événement.'; return; }
    submit.disabled = true;
    const { error } = editing.ev ? await sb.from('club_events').update(row).eq('id', editing.ev.id) : await sb.from('club_events').insert(row);
    submit.disabled = false;
    if (error) { err.textContent = A.errMsg(error); return; }
    track(editing.ev ? 'club_event_edit' : 'club_event_new', { kind: row.kind });
    E.closeModal('modal-club-event');
    E.toast(editing.ev ? 'Événement modifié.' : 'Événement ajouté à l’agenda du club.');
    editing = null;
    if (after) after();
  };

  window.RugbyClub = { render, homeCard, upcoming, card, openForm, weekend };
})();
