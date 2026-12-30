/* Agenda et convocations : matchs, entraînements et autres rendez-vous de l'équipe.
   Chaque membre répond présent, absent ou peut-être (avec un commentaire) ; le staff crée les événements,
   voit qui vient, relance les joueurs sans réponse et peut saisir une réponse à la place d'un joueur. */
(function () {
  'use strict';

  const $ = s => document.querySelector(s);
  const E = window.RugbyEditor;
  const A = window.RugbyAccount;
  if (!A || !A.isActive()) { window.RugbyAgenda = { render: () => {}, upcoming: async () => null }; return; }
  const sb = A.sb;
  const track = (name, props) => { if (window.RugbyTrack) window.RugbyTrack.track(name, props); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /** Notes : les adresses web deviennent des liens (ouverts dans un nouvel onglet), affichés sans « https:// ». */
  const linkify = s => esc(s).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)»]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls); b.textContent = label; b.onclick = e => { e.stopPropagation(); fn(b); }; return b; };
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

  /* ---------- Dates ---------- */
  const time = d => { d = new Date(d); return `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}`; };
  const dayShort = d => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const dayLong = d => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const monday = d => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  function weekLabel(d) {
    const w = monday(d).getTime(), now = monday(new Date()).getTime(), week = 7 * 864e5;
    if (w === now) return 'Cette semaine';
    if (w === now + week) return 'La semaine prochaine';
    if (w === now - week) return 'La semaine dernière';
    return 'Semaine du ' + new Date(w).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  }
  const toInputDate = d => { d = new Date(d); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const toInputTime = d => { d = new Date(d); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  /* ---------- Libellés ---------- */
  const KIND = { match: 'Match', training: 'Entraînement', other: 'Rendez-vous' };
  const label = ev => ev.kind === 'match' ? `${ev.home === false ? 'À' : 'Contre'} ${ev.opponent || 'adversaire à définir'}` : ev.title;
  const short = ev => `${ev.kind === 'match' ? 'Match' : ev.kind === 'training' ? 'Entraînement' : ev.title} ${dayShort(ev.starts_at)}`;
  const STATUS = { yes: 'Présent', no: 'Absent', maybe: 'Peut-être' };

  /* ---------- Données ---------- */
  // Photos : seulement pour la fiche d'un événement (elles pèsent environ 45 Ko chacune, inutiles pour les listes)
  async function members(teamId, photos, posts) {
    const { data } = await sb.from('team_members').select(`user_id, role, status, plays, profiles!team_members_user_profile_fk(display_name${photos ? ', avatar' : ''}${posts ? ', positions' : ''})`).eq('team_id', teamId).eq('status', 'active');
    // Convoqués : les joueurs, et le staff (coach, admin) qui « joue aussi »
    return (data || []).map(m => ({ id: m.user_id, role: m.role, plays: !!m.plays, convoked: m.role === 'player' || !!m.plays, name: (m.profiles && m.profiles.display_name) || 'Membre', photo: m.profiles && m.profiles.avatar, posts: (m.profiles && m.profiles.positions) || [] })).sort((a, b) => a.name.localeCompare(b.name));
  }
  async function responsesFor(ids) {
    if (!ids.length) return [];
    const { data } = await sb.from('event_responses').select('event_id, user_id, status, comment, set_by, updated_at').in('event_id', ids);
    // Réponses données hors ligne, pas encore parties : affichées comme déjà prises en compte
    const waiting = window.RugbyOffline ? window.RugbyOffline.pending(ids) : [];
    if (!waiting.length) return data || [];
    const rest = (data || []).filter(r => !waiting.some(w => w.event_id === r.event_id && w.user_id === r.user_id));
    return rest.concat(waiting.map(w => Object.assign({ comment: null, updated_at: w.at }, w)));
  }
  /** Compteurs : seuls les convoqués (joueurs + staff qui joue aussi) comptent ; le reste du staff n'est pas convoqué. */
  function summarize(ev, resp, team) {
    const players = team.filter(m => m.convoked);
    const mine = resp.filter(r => r.event_id === ev.id);
    const byUser = {}; mine.forEach(r => { byUser[r.user_id] = r; });
    const count = s => mine.filter(r => r.status === s && players.find(m => m.id === r.user_id)).length;
    const meConvoked = !!players.find(m => m.id === (A.user() || {}).id);
    return { yes: count('yes'), no: count('no'), maybe: count('maybe'), none: players.filter(p => !byUser[p.id]).length, players: players.length, byUser, meConvoked };
  }

  /* ---------- Postes couverts (staff) : aurons-nous une mêlée, une charnière… avec les présents ? ---------- */
  // Le premier poste du profil compte ; le second sert de solution de rechange. [nom, postes, joueurs à XV]
  const LINES = [['1re ligne', ['Pilier', 'Talonneur'], 3], ['2e ligne', ['2e ligne'], 2], ['3e ligne', ['3e ligne'], 3],
    ['Charnière', ['Demi de mêlée', 'Demi d’ouverture'], 2], ['Centres', ['Centre'], 2], ['Ailiers et arrière', ['Ailier', 'Arrière'], 3]];
  const FORWARDS = LINES.slice(0, 3).flatMap(l => l[1]);
  /** « 7 avants, 5 trois-quarts » parmi les joueurs qui ont renseigné leur poste. */
  function split(list) {
    const known = list.filter(m => m.posts.length), f = known.filter(m => FORWARDS.includes(m.posts[0])).length;
    return known.length ? `${plural(f, 'avant', 'avants')}, ${known.length - f} trois-quarts` : '';
  }
  function coverage(list, youth) {
    const known = list.filter(m => m.posts.length);
    if (!known.length) return null;
    const box = el('div', 'cover'), row = el('div', 'cover-lines');
    LINES.forEach(([name, posts, need]) => {
      const main = known.filter(m => posts.includes(m.posts[0])), spare = known.filter(m => !main.includes(m) && m.posts.some(p => posts.includes(p)));
      const any = main.concat(spare), missing = posts.length > 1 ? posts.filter(p => !any.some(m => m.posts.includes(p))) : [];
      // Équipes de jeunes : effectifs différents du XV, on compte sans juger
      const state = youth ? '' : main.length >= need && !missing.length ? ' ok' : any.length >= need && !missing.length ? ' mid' : ' low';
      const c = el('div', 'cover-line' + state, `<strong>${main.length}${youth ? '' : `<i>/${need}</i>`}</strong><span>${name}</span>${spare.length ? `<small>+${spare.length} en dépannage</small>` : ''}${!youth && missing.length ? `<small class="cover-miss">sans ${missing.map(p => p.toLowerCase()).join(' ni ')}</small>` : ''}`);
      row.appendChild(c);
    });
    box.appendChild(el('div', 'todo-head', 'Postes couverts par les présents'));
    box.appendChild(row);
    const blank = list.length - known.length;
    if (blank) box.appendChild(el('small', 'muted', `${plural(blank, 'présent n’a', 'présents n’ont')} pas indiqué de poste dans ${blank > 1 ? 'leur' : 'son'} profil.`));
    return box;
  }
  /** Présents et peut-être d'un événement, avec leurs postes (séances d'entraînement). */
  async function roster(ev) {
    const [resp, all] = await Promise.all([responsesFor([ev.id]), members(ev.team_id, false, true)]);
    const by = s => all.filter(m => m.convoked && resp.some(r => r.user_id === m.id && r.status === s));
    return { yes: by('yes'), maybe: by('maybe') };
  }

  /** Événements à venir (14 jours) pour l'accueil. */
  async function upcoming(team) {
    if (!team || !A.user()) return null;
    const me = A.user().id;
    const from = startOfDay(new Date()).toISOString(), to = new Date(Date.now() + 14 * 864e5).toISOString();
    const [{ data: evs, error }, { count }] = await Promise.all([
      sb.from('team_events').select('*').eq('team_id', team.id).eq('cancelled', false).gte('starts_at', from).lte('starts_at', to).order('starts_at'),
      sb.from('team_events').select('id', { count: 'exact', head: true }).eq('team_id', team.id)
    ]);
    if (error) return { events: [], total: 0 };
    const list = (evs || []).filter(e => new Date(e.starts_at) > Date.now() - 3 * 3600e3);
    const [resp, team_] = await Promise.all([responsesFor(list.map(e => e.id)), members(team.id)]);
    return {
      total: count || 0,
      events: list.map(ev => { const s = summarize(ev, resp, team_); return Object.assign({}, ev, { sum: s, convoked: s.meConvoked, mine: s.byUser[me] ? s.byUser[me].status : null }); })
    };
  }

  // Après une réponse, on propose d'activer les notifications (au plus une fois par semaine, voir js/push.js)
  const askPush = () => setTimeout(() => { if (window.RugbyPush && window.RugbyPush.maybeAsk) window.RugbyPush.maybeAsk(); }, 1500);
  async function answer(evId, status, userId, comment) {
    const me = A.user().id, uid = userId || me;
    const row = { event_id: evId, user_id: uid, status, set_by: me };
    if (comment !== undefined) row.comment = comment || null;
    const O = window.RugbyOffline;
    const { error } = navigator.onLine ? await sb.from('event_responses').upsert(row) : { error: { message: 'network' } };
    if (error && O && O.isNetwork(error)) {
      O.queueAnswer(row);
      E.toast('Hors ligne : réponse gardée sur cet appareil, elle partira dès le retour du réseau.');
      return 'queued';
    }
    if (error) { E.toast('Réponse impossible : ' + error.message); return false; }
    track('rsvp', { status, for_other: uid !== me });
    askPush();
    return true;
  }
  async function clearAnswer(evId, userId) {
    if (!navigator.onLine) { E.toast('Hors ligne : change plutôt ta réponse, ou réessaie au retour du réseau.'); return; }
    const { error } = await sb.from('event_responses').delete().match({ event_id: evId, user_id: userId });
    if (error) E.toast(error.message);
  }
  /** evId : un événement, ou une liste (planning, import, annulation groupée : une seule notification). */
  async function notify(evId, kind) {
    try {
      const { data, error } = await sb.functions.invoke('push-notify', { body: Array.isArray(evId) ? { event_ids: evId, kind } : { event_id: evId, kind } });
      if (error) throw error;
      return data || {};
    } catch (e) { console.warn('push-notify', e); return null; }
  }
  /** Message prêt pour le groupe WhatsApp, avec le lien direct vers l'événement. */
  function waText(ev, names) {
    const link = `${location.origin}${location.pathname}#/agenda/${ev.id}`;
    return `${short(ev)} à ${time(ev.starts_at)}${ev.location ? ' (' + ev.location + ')' : ''} : merci de répondre Présent, Peut-être ou Absent dans Rugbeo.${names && names.length ? ` Pas encore de réponse : ${names.join(', ')}.` : ''}\n${link}`;
  }
  const openWhatsApp = text => { track('event_reminder_whatsapp'); window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener'); };
  /** Après une convocation ou un changement : dit combien de téléphones l'ont reçue, sinon propose WhatsApp. */
  async function report(pending, ev, what) {
    const res = await pending, e = /^Convocation/.test(what) ? 'e' : '';
    if (!res) return E.toast(`${what} enregistré${e}, mais la notification n’a pas pu partir. Préviens l’équipe sur WhatsApp.`);
    if (!res.recipients) return E.toast(`${what} enregistré${e}.`);
    if (res.sent) return E.toast(`${what} envoyé${e} sur ${plural(res.sent, 'téléphone', 'téléphones')}.`);
    if (await window.RugbyDialog.confirm('Personne dans l’équipe n’a encore activé les notifications : c’est bien dans l’agenda, mais aucun téléphone n’a été prévenu. Envoie le message dans le groupe WhatsApp.', { title: 'Notification non envoyée', ok: 'Envoyer sur WhatsApp', cancel: 'Fermer' })) openWhatsApp(waText(ev));
  }
  async function remind(ev, names) {
    const res = await notify(ev.id, 'event_reminder');
    track('event_reminder', { recipients: res && res.recipients });
    if (!res) E.toast('Relance impossible pour le moment.');
    else if (!res.recipients) E.toast('Tous les joueurs ont déjà répondu.');
    else {
      // Les notifications ne touchent que ceux qui les ont activées : on propose tout de suite WhatsApp pour les autres
      const msg = res.sent
        ? `Rappel envoyé sur ${plural(res.sent, 'téléphone', 'téléphones')}. Les joueurs sans notifications ne l’ont pas reçu : envoie aussi le message dans le groupe WhatsApp.`
        : 'Aucun joueur sans réponse n’a activé les notifications : rien n’est parti. Envoie plutôt le message dans le groupe WhatsApp.';
      if (await window.RugbyDialog.confirm(msg, { title: res.sent ? 'Relance envoyée' : 'Relance non envoyée', ok: 'Envoyer sur WhatsApp', cancel: 'Fermer' })) openWhatsApp(waText(ev, names));
    }
  }

  /* ---------- Page Agenda ---------- */
  let tab = 'next';
  let seq = 0;
  // Temps réel : les réponses arrivent sans recharger (le staff voit qui répond depuis sa notification)
  let live = null, liveTimer = null;
  function watch(ids, redraw) {
    if (live) { sb.removeChannel(live); live = null; }
    if (!ids.length || !sb.channel) return;
    live = sb.channel('responses-' + ids[0])
      .on('postgres_changes', { event: '*', schema: 'public', table: 'event_responses', filter: ids.length === 1 ? 'event_id=eq.' + ids[0] : `event_id=in.(${ids.slice(0, 100).join(',')})` }, () => {
        clearTimeout(liveTimer);
        // On ne coupe pas quelqu'un en train d'écrire son commentaire
        liveTimer = setTimeout(() => { const a = document.activeElement; if (a && a.closest && a.closest('#hub-agenda') && a.tagName === 'INPUT') return; redraw(); }, 600);
      })
      .subscribe();
  }
  /** quick : écran de réponse directe, ouvert depuis la notification (iPhone : pas de boutons dans la notification). */
  async function render(root, eventId, quick, keep) {
    const my = ++seq;
    // Rafraîchissement après une réponse : on garde la position dans la page (on voit son bouton devenir vert)
    const sc = keep ? scroller(root) : null, y = sc ? sc.scrollTop : 0;
    if (sc) root.style.minHeight = root.offsetHeight + 'px';
    const restore = () => { if (sc && my === seq) { sc.scrollTop = y; root.style.minHeight = ''; } };
    root.replaceChildren();
    const team = A.team();
    if (!A.isLoggedIn()) {
      // Visiteur : on explique à quoi sert la page au lieu d'afficher une page vide
      const box = el('div', 'soon-card', '<h2>Agenda et convocations</h2><p>Retrouve ici les matchs et entraînements de ton équipe. Le coach crée les événements, chaque joueur répond présent, peut-être ou absent en un clic, et le coach voit tout de suite qui sera là.</p>');
      box.appendChild(btn('Créer un compte gratuit', 'primary', () => A.openAuth('signup')));
      box.appendChild(btn('J’ai déjà un compte', 'outline', () => A.openAuth('login')));
      root.appendChild(box); return;
    }
    if (!team) {
      const box = el('div', 'soon-card', '<h2>Agenda</h2><p>Rejoins ou crée ton équipe pour voir les matchs et entraînements.</p>');
      box.appendChild(btn('Rejoindre mon équipe', 'primary', () => E.go('team')));
      root.appendChild(box); return;
    }
    if (eventId && quick) return renderQuick(root, eventId, my);
    if (eventId) return renderEvent(root, eventId, my);
    const staff = A.isStaff();
    // Une seule barre : onglets à gauche posés sur le trait, actions à droite décollées du trait
    const bar = el('div', 'page-bar');
    const tabs = el('div', 'tabs small');
    const CL = window.RugbyClub, withClub = !!(team.club_id && CL);
    if (tab === 'club' && !withClub) tab = 'next';
    [['next', 'À venir'], ['past', 'Passés']].concat(withClub ? [['club', 'Le club']] : []).forEach(([id, l]) => { const b = el('button', 'tab' + (tab === id ? ' active' : '')); b.textContent = l; b.onclick = () => { tab = id; render(root); }; tabs.appendChild(b); });
    bar.appendChild(tabs);
    const acts = el('div', 'page-actions');
    acts.appendChild(btn('S’abonner', 'outline small', () => openSubscribe()));
    bar.appendChild(acts);
    if (tab === 'club') {
      // Programme de tout le club : le bureau ajoute les événements du club (soirée, tournoi, réunion…)
      if (A.isClubAdmin(team.club_id)) acts.appendChild(btn('+ Événement du club', 'primary small', () => CL.openForm(team.club_id, null, () => render(root))));
      else acts.replaceChildren();
      root.appendChild(bar);
      const box = el('div', 'agenda-list club-program'); root.appendChild(box);
      return CL.render(box, team);
    }
    if (staff) {
      if (window.RugbyAgenda.openImport) acts.appendChild(btn('Importer les matchs', 'outline small', () => window.RugbyAgenda.openImport()));
      acts.appendChild(btn('+ Nouvel événement', 'primary small', () => openForm()));
    }
    root.appendChild(bar);
    const list = el('div', 'agenda-list'); root.appendChild(list);
    list.appendChild(el('p', 'muted', 'Chargement…'));
    // Partenaires du club demandés en même temps que les événements (avant : après, et la liste les attendait)
    const SP = window.RugbySponsors;
    const sponsorsP = SP && team.club_id ? SP.load(team.club_id).catch(() => []) : Promise.resolve([]);
    const now = new Date();
    let q = sb.from('team_events').select('*').eq('team_id', team.id);
    q = tab === 'next' ? q.gte('starts_at', new Date(now - 3 * 3600e3).toISOString()).order('starts_at').limit(60) : q.lt('starts_at', new Date(now - 3 * 3600e3).toISOString()).order('starts_at', { ascending: false }).limit(40);
    const [{ data: teamEvs, error }, clubEvs] = await Promise.all([q, tab === 'next' && withClub ? CL.upcoming(team.club_id).catch(() => []) : Promise.resolve([])]);
    if (my !== seq) return;
    // Événements du club (soirée, tournoi…) mêlés à ceux de l'équipe, dans les semaines déjà affichées
    const lastShown = teamEvs && teamEvs.length === 60 ? new Date(teamEvs[59].starts_at) : null;
    const evs = error ? [] : teamEvs.concat(clubEvs.filter(c => !lastShown || new Date(c.starts_at) <= lastShown)).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
    if (error) { list.replaceChildren(window.RugbyOffline && window.RugbyOffline.isNetwork(error) ? window.RugbyOffline.card(() => render(root)) : el('p', 'library-empty', 'Erreur : ' + esc(error.message))); return; }
    const [resp, team_] = await Promise.all([responsesFor(evs.filter(e => e.source !== 'club').map(e => e.id)), members(team.id)]);
    if (my !== seq) return;
    list.replaceChildren();
    if (window.RugbyPerf) setTimeout(() => window.RugbyPerf.ready('agenda'), 0);
    if (!evs.length) {
      const empty = el('div', 'soon-card agenda-empty', tab === 'next'
        ? (staff ? '<h2>Rien de prévu</h2><p>Crée le prochain entraînement ou match. Tes joueurs sont prévenus et répondent présent, peut-être ou absent en un appui.</p>' : '<h2>Rien de prévu</h2><p>Les matchs et entraînements apparaîtront ici dès que le coach les aura créés.</p>')
        : '<h2>Aucun événement passé</h2>');
      if (staff && tab === 'next') {
        empty.appendChild(btn('+ Créer un événement', 'primary', () => openForm()));
        if (window.RugbyAgenda.openImport) empty.appendChild(btn('Importer les matchs de la fédération', 'outline', () => window.RugbyAgenda.openImport()));
      }
      list.appendChild(empty); return;
    }
    watch(evs.filter(e => e.source !== 'club').map(e => e.id), () => { if (my === seq) render(root, undefined, undefined, true); });
    // Partenaires du club : une annonce toutes les 4 lignes, à tour de rôle (pas ceux réservés aux adultes sur une équipe de jeunes)
    const sponsors = SP && team && team.club_id ? SP.forTeam(await sponsorsP, team) : [];
    if (my !== seq) return;
    const first = sponsors.length ? sponsors.indexOf(SP.pick(sponsors, 'agenda-' + team.club_id)) : 0;
    let lastWeek = '';
    evs.forEach((ev, i) => {
      const w = weekLabel(ev.starts_at);
      if (w !== lastWeek) { list.appendChild(el('h4', 'home-h4 agenda-week', w)); lastWeek = w; }
      list.appendChild(ev.source === 'club' ? CL.card(ev, () => render(root)) : card(ev, summarize(ev, resp, team_), staff, () => render(root, undefined, undefined, true)));
      // Toutes les 4 lignes ; sur une liste courte (2 à 4 événements), une seule après le 2e ; jamais après le dernier
      const slot = (i + 1) % 4 === 0 ? (i + 1) / 4 - 1 : (evs.length < 5 && i === 1 ? 0 : -1);
      if (sponsors.length && slot >= 0 && i < evs.length - 1) list.appendChild(SP.card(sponsors[(first + slot) % sponsors.length], { cls: 'agenda-sponsor', tag: 'Partenaire' }));
    });
    restore();
  }
  /** Élément qui défile (la page de la vue, sinon le document). */
  function scroller(node) {
    for (let n = node; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n; }
    return document.scrollingElement;
  }

  function dateBlock(ev) {
    const d = new Date(ev.starts_at);
    return el('div', 'ev-date ' + ev.kind, `<span>${d.toLocaleDateString('fr-FR', { weekday: 'short' })}</span><strong>${d.getDate()}</strong><span>${d.toLocaleDateString('fr-FR', { month: 'short' })}</span>`);
  }
  /** getComment (facultatif) : commentaire tapé avant d'avoir choisi une réponse, envoyé avec elle. */
  function rsvpButtons(ev, current, onDone, big, getComment) {
    const row = el('div', 'rsvp' + (big ? ' big' : ''));
    [['yes', 'Présent'], ['maybe', 'Peut-être'], ['no', 'Absent']].forEach(([s, l]) => {
      const b = btn(l, 'rsvp-btn ' + s, async () => {
        if (ev.cancelled) return;
        // La réponse s'affiche tout de suite ; si l'envoi échoue, on remet l'ancienne
        const show = v => row.querySelectorAll('.rsvp-btn').forEach(x => x.setAttribute('aria-pressed', String(x.classList.contains(v))));
        show(current === s ? 'aucune' : s);
        const ok = current === s ? (await clearAnswer(ev.id, A.user().id), true) : await answer(ev.id, s, undefined, getComment ? getComment() : undefined);
        if (ok) { if (ok !== 'queued') E.toast(current === s ? 'Réponse retirée.' : `Réponse envoyée : ${STATUS[s].toLowerCase()}.`); onDone(); }
        else show(current || 'aucune');
      });
      b.setAttribute('aria-pressed', String(current === s));
      if (ev.cancelled) b.disabled = true;
      row.appendChild(b);
    });
    return row;
  }
  function counts(sum) {
    const total = sum.yes + sum.no + sum.maybe + sum.none || 1;
    return el('div', 'ev-counts', `<div class="pres-bar"><i class="y" style="width:${100 * sum.yes / total}%"></i><i class="m" style="width:${100 * sum.maybe / total}%"></i><i class="n" style="width:${100 * sum.no / total}%"></i></div>
      <div class="pres-legend"><span class="y">${sum.yes} présent${sum.yes > 1 ? 's' : ''}</span>${sum.maybe ? `<span class="m">${sum.maybe} peut-être</span>` : ''}<span class="n">${sum.no} absent${sum.no > 1 ? 's' : ''}</span>${sum.none ? `<span class="w">${sum.none} sans réponse</span>` : ''}</div>`);
  }
  function card(ev, sum, staff, refresh) {
    const c = el('div', 'ev-card' + (ev.cancelled ? ' cancelled' : ''));
    c.appendChild(dateBlock(ev));
    const body = el('div', 'ev-body');
    const meta = el('div', 'ev-meta', `<span class="ev-kind ${ev.kind}">${KIND[ev.kind]}</span><span>${time(ev.starts_at)}${ev.meet_at ? ` · RDV ${time(ev.meet_at)}` : ''}</span>${ev.cancelled ? '<span class="ev-cancel">Annulé</span>' : ''}`);
    body.appendChild(meta);
    body.appendChild(el('div', 'ev-title', esc(label(ev))));
    if (ev.location) body.appendChild(el('div', 'ev-place', esc(ev.location)));
    const mine = sum.byUser[A.user().id];
    if (sum.meConvoked && !ev.cancelled && new Date(ev.starts_at) > Date.now() - 3 * 3600e3) body.appendChild(rsvpButtons(ev, mine && mine.status, refresh));
    if (!ev.cancelled) body.appendChild(counts(sum));   // tout le monde voit qui vient
    // Annuler, rétablir, supprimer : dans la fiche de l'événement (menu ⋯), plus sur chaque carte de la liste
    c.appendChild(body);
    c.onclick = () => E.go('agenda', ev.id);
    if (window.RugbyA11y && window.RugbyA11y.clickable) window.RugbyA11y.clickable(body.querySelector('.ev-title'), `${label(ev)}, ${short(ev)} : ouvrir la fiche`);
    return c;
  }

  /* ---------- Détail d'un événement ---------- */
  async function renderEvent(root, id, my) {
    const { data: ev, error } = await sb.from('team_events').select('*').eq('id', id).maybeSingle();
    if (my !== seq) return;
    if (error || !ev) { root.appendChild(el('p', 'library-empty', 'Cet événement n’existe plus.')); root.appendChild(btn('‹ Retour à l’agenda', 'outline', () => E.go('agenda'))); return; }
    if (A.team() && ev.team_id !== A.team().id) A.selectTeam(ev.team_id);
    const SE = window.RugbySeances, RI = window.RugbyRides;
    const [resp, team_, session] = await Promise.all([responsesFor([ev.id]), members(ev.team_id, true, true), SE && ev.kind === 'training' ? SE.forEvent(ev.id).catch(() => null) : null]);
    if (my !== seq) return;
    const staff = A.isStaff();
    const sum = summarize(ev, resp, team_);
    const me = A.user().id, mine = sum.byUser[me];
    const refresh = () => render(root, id);
    watch([ev.id], () => { if (my === seq) refresh(); });
    root.appendChild(btn('‹ Agenda', 'ghost back-link', () => E.go('agenda')));

    const info = el('div', 'ev-detail' + (ev.cancelled ? ' cancelled' : ''));
    info.appendChild(el('div', 'ev-meta', `<span class="ev-kind ${ev.kind}">${KIND[ev.kind]}</span>${ev.cancelled ? '<span class="ev-cancel">Annulé</span>' : ''}`));
    info.appendChild(el('h2', '', esc(label(ev))));
    const lines = [`<strong>${cap(dayLong(ev.starts_at))} · ${time(ev.starts_at)}</strong>`];
    if (ev.meet_at) lines.push(`Rendez-vous à ${time(ev.meet_at)}`);
    if (ev.location) lines.push(`<a class="link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.location)}" target="_blank" rel="noopener">${esc(ev.location)}</a>`);
    info.appendChild(el('div', 'ev-lines', lines.map(l => `<div>${l}</div>`).join('')));
    if (ev.notes) info.appendChild(el('p', 'ev-notes', linkify(ev.notes)));
    const tools = el('div', 'ev-tools');
    if (ev.kind === 'match' && window.RugbySheets) tools.appendChild(btn(staff ? 'Feuille de match' : 'Voir la compo', 'secondary small', () => E.go('compos', ev.id)));
    // Stats du match : le staff les saisit (en direct ou après) ; les joueurs les voient une fois saisies
    if (ev.kind === 'match' && ev.video_url) tools.appendChild(btn('▶ Voir la vidéo', 'secondary small', () => openVideo(ev.video_url)));
    // Le staff ajoute ou change la vidéo depuis le menu ⋯ (ci-dessous)
    const editVideo = async () => {
      const url = await askVideo(ev.video_url, 'match');
      if (url === null) return;
      const { error } = await sb.from('team_events').update({ video_url: url || null }).eq('id', ev.id);
      if (error) return E.toast(A.errMsg(error));
      E.toast(url ? 'Vidéo ajoutée : toute l’équipe peut la voir.' : 'Vidéo retirée.');
      render(root, ev.id);
    };
    const MS = window.RugbyMatchStats;
    if (ev.kind === 'match' && MS) {
      const b = btn(staff ? 'Stats du match' : 'Voir les stats', 'secondary small', () => MS.open(ev));
      if (staff) tools.appendChild(b); else MS.has(ev.id).then(ok => { if (ok) tools.insertBefore(b, tools.children[1] || null); });
    }
    if (session) tools.appendChild(btn('Voir la séance', 'secondary small', () => SE.open(session.id)));
    else if (staff && SE && ev.kind === 'training' && !ev.cancelled) tools.appendChild(btn('Préparer la séance', 'secondary small', () => SE.prepare(ev)));
    tools.appendChild(btn('Ajouter à mon agenda', 'outline small', () => downloadIcs(ev)));
    if (staff) {
      tools.appendChild(btn('Modifier', 'outline small', () => openForm(ev)));
      // Pour une séance d'un planning : « seulement celle-ci » ou « celle-ci et les suivantes »
      const scope = (question, run) => async () => {
        if (!ev.series_id) { if (await window.RugbyDialog.confirm(question)) run([ev]); return; }
        const next = await seriesFrom(ev);
        choose(info, question, [[`Seulement le ${dayShort(ev.starts_at)}`, () => run([ev])], [`Celle-ci et les ${next.length - 1} suivantes`, () => run(next)]]);
      };
      // Actions rares et sensibles : rangées dans le menu ⋯, avec confirmation
      const items = (ev.kind === 'match' ? [[ev.video_url ? 'Changer la vidéo' : 'Ajouter la vidéo du match (Veo…)', editVideo]] : []).concat([
        [ev.cancelled ? 'Rétablir l’événement' : 'Annuler l’événement', ev.cancelled ? () => setCancelled([ev], false, refresh)
          : scope(`Annuler « ${label(ev)} » ? Les membres seront prévenus.`, list => setCancelled(list, true, refresh))],
        ['Supprimer définitivement', scope(`Supprimer définitivement « ${label(ev)} » et les réponses ?`, async list => {
          const { error: err } = await sb.from('team_events').delete().in('id', list.map(x => x.id));
          if (err) return E.toast(err.message);
          E.toast(list.length > 1 ? `${list.length} séances supprimées.` : 'Événement supprimé.'); E.go('agenda');
        })]
      ]);
      const more = btn('⋯', 'outline small', () => window.RugbySelect.openMenu(more, items, label(ev)));
      more.title = 'Plus d’actions'; more.setAttribute('aria-label', ev.kind === 'match' ? 'Plus d’actions : vidéo, annuler ou supprimer' : 'Plus d’actions : annuler ou supprimer'); more.setAttribute('aria-haspopup', 'menu');
      tools.appendChild(more);
    }
    info.appendChild(tools);
    root.appendChild(info);

    // Ma réponse (seulement si je suis convoqué)
    if (sum.meConvoked && !ev.cancelled && new Date(ev.starts_at) > Date.now() - 3 * 3600e3) {
      const box = el('div', 'ev-answer');
      box.appendChild(el('div', 'todo-head', 'Ta réponse'));
      // Tout s'enregistre tout seul : la réponse dès le clic, le commentaire dès qu'on arrête d'écrire
      const input = el('input'); input.type = 'text'; input.maxLength = 140; input.placeholder = 'Commentaire : retard, blessure…'; input.value = (mine && mine.comment) || '';
      box.appendChild(rsvpButtons(ev, mine && mine.status, refresh, true, () => input.value.trim()));
      const f = el('div', 'ev-comment');
      const state = el('small', 'muted ev-comment-state', '');
      f.append(input, state);
      let timer = null, saved = input.value.trim();
      const saveComment = async () => {
        clearTimeout(timer);
        const v = input.value.trim();
        if (v === saved) return;
        if (!mine) { state.textContent = 'Envoyé avec ta réponse.'; return; }
        state.textContent = 'Enregistrement…';
        if (await answer(ev.id, mine.status, me, v)) { saved = v; mine.comment = v; state.textContent = 'Enregistré ✓'; }
        else state.textContent = '';
      };
      input.oninput = () => { state.textContent = ''; clearTimeout(timer); timer = setTimeout(saveComment, 1200); };
      input.onblur = saveComment;
      input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } };
      box.appendChild(f);
      root.appendChild(box);
    }

    // Covoiturage (déplacements) : arrive quand il est prêt, sans retarder la fiche
    if (RI) {
      const spot = el('div', 'rides-slot'); root.appendChild(spot);
      RI.block(ev, team_).then(b => { if (b && my === seq) spot.replaceWith(b); else spot.remove(); }).catch(() => spot.remove());
    }

    // Qui vient
    const players = team_.filter(m => m.convoked), staffList = team_.filter(m => !m.convoked);
    const groups = [['yes', 'Présents'], ['maybe', 'Peut-être'], ['no', 'Absents']];
    const who = el('div', 'ev-who');
    who.appendChild(counts(sum));
    if (staff && !ev.cancelled && ev.kind !== 'other') { const cov = coverage(players.filter(p => sum.byUser[p.id] && sum.byUser[p.id].status === 'yes'), (A.team() || {}).youth); if (cov) who.appendChild(cov); }
    if (staff && sum.none && !ev.cancelled) {
      const nonRep = players.filter(p => !sum.byUser[p.id]);
      const acts = el('div', 'ev-remind');
      acts.appendChild(btn(`Relancer ${nonRep.length > 1 ? 'les ' + nonRep.length + ' joueurs' : 'le joueur'} sans réponse`, 'primary', () => remind(ev, nonRep.map(p => p.name))));
      acts.appendChild(btn('Envoyer sur WhatsApp', 'outline', () => openWhatsApp(waText(ev, nonRep.map(p => p.name)))));
      who.appendChild(acts);
    }
    const person = (m, r) => {
      const row = el('div', 'member-row ev-person');
      row.appendChild(window.RugbyProfile ? window.RugbyProfile.avatar(m.name, m.photo) : el('div', 'avatar', esc(m.name.trim().slice(0, 1).toUpperCase() || '?')));
      const set = r && r.set_by && r.set_by !== m.id ? ' · saisi par le staff' : '';
      row.appendChild(el('div', 'who', `${esc(m.name)}${m.id === me ? ' (moi)' : ''}${m.role !== 'player' ? ` <span class="role-badge ${m.role}">${m.role === 'coach' ? 'Coach' : 'Admin'}</span>` : ''}${r && r.comment ? `<small>« ${esc(r.comment)} »</small>` : ''}${set ? `<small>${set.slice(3)}</small>` : ''}`));
      if (staff && m.convoked && m.id !== me && !ev.cancelled) {
        const sel = el('select', 'select small');
        [['', '—'], ['yes', 'Présent'], ['maybe', 'Peut-être'], ['no', 'Absent']].forEach(([v, l]) => { const o = el('option'); o.value = v; o.textContent = l; o.selected = (r ? r.status : '') === v; sel.appendChild(o); });
        sel.onclick = e => e.stopPropagation();
        sel.onchange = async () => { if (sel.value) await answer(ev.id, sel.value, m.id); else await clearAnswer(ev.id, m.id); refresh(); };
        sel.title = 'Saisir la réponse à sa place'; sel.setAttribute('aria-label', `Réponse de ${m.name}`);
        row.appendChild(sel);
      }
      return row;
    };
    // « Sans réponse » en premier : c'est ce que le staff vient chercher
    const head = (key, text) => { const h = el('h4', 'home-h4', text); h.id = 'grp-' + key; h.tabIndex = -1; return h; };
    const none = players.filter(p => !sum.byUser[p.id]);
    if (none.length) { who.appendChild(head('w', `Sans réponse (${none.length})`)); none.forEach(m => who.appendChild(person(m, null))); }
    groups.forEach(([s, l]) => {
      const list = players.filter(m => sum.byUser[m.id] && sum.byUser[m.id].status === s);
      if (!list.length) return;
      who.appendChild(head({ yes: 'y', maybe: 'm', no: 'n' }[s], `${l} (${list.length})`));
      list.forEach(m => who.appendChild(person(m, sum.byUser[m.id])));
    });
    // Les compteurs mènent à la liste correspondante
    who.querySelectorAll('.pres-legend span').forEach(sp => {
      const key = sp.className, target = () => who.querySelector('#grp-' + key);
      if (!target()) return;
      sp.classList.add('linkish'); sp.setAttribute('role', 'link'); sp.tabIndex = 0;
      const goTo = () => { const t = target(); t.scrollIntoView({ behavior: 'smooth', block: 'start' }); t.focus({ preventScroll: true }); };
      sp.onclick = goTo; sp.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goTo(); } };
    });
    if (staffList.length && staff) { who.appendChild(el('h4', 'home-h4 muted', `Staff non convoqué (${staffList.length})`)); staffList.forEach(m => who.appendChild(person(m, null))); }
    root.appendChild(who);
  }

  /* ---------- Réponse directe (depuis la notification) ---------- */
  async function renderQuick(root, id, my) {
    const { data: ev } = await sb.from('team_events').select('*').eq('id', id).maybeSingle();
    if (my !== seq) return;
    if (!ev) { root.appendChild(el('p', 'library-empty', 'Cet événement n’existe plus.')); root.appendChild(btn('‹ Agenda', 'outline', () => E.go('agenda'))); return; }
    const [resp, team_] = await Promise.all([responsesFor([ev.id]), members(ev.team_id)]);
    if (my !== seq) return;
    // Moi et mes jeunes convoqués pour cet événement (un parent répond pour son enfant)
    const own = A.authUser().id, kids = A.kids().map(k => k.id);
    const people = team_.filter(m => m.convoked && (m.id === own || kids.includes(m.id)));
    if (!people.length) return renderEvent(root, id, my);
    const first = people[0].id;
    if (A.team() && (A.team().id !== ev.team_id || (A.team().who || own) !== first)) A.selectTeam(ev.team_id + (first !== own ? '|' + first : ''));
    const byUser = {}; resp.forEach(r => { byUser[r.user_id] = r; });
    const box = el('div', 'quick-rsvp' + (ev.cancelled ? ' cancelled' : ''));
    box.appendChild(el('div', 'ev-meta', `<span class="ev-kind ${ev.kind}">${KIND[ev.kind]}</span>${ev.cancelled ? '<span class="ev-cancel">Annulé</span>' : ''}`));
    box.appendChild(el('h2', '', esc(label(ev))));
    box.appendChild(el('p', 'quick-when', `<strong>${cap(dayLong(ev.starts_at))} · ${time(ev.starts_at)}</strong>${ev.meet_at ? `<br>Rendez-vous à ${time(ev.meet_at)}` : ''}${ev.location ? `<br>${esc(ev.location)}` : ''}`));
    const past = new Date(ev.starts_at) < Date.now() - 3 * 3600e3;
    if (ev.cancelled || past) box.appendChild(el('p', 'muted', ev.cancelled ? 'Cet événement est annulé : pas besoin de répondre.' : 'Cet événement est passé.'));
    else people.forEach(p => {
      const cur = byUser[p.id] && byUser[p.id].status;
      const part = el('div', 'quick-person');
      part.appendChild(el('div', 'todo-head', people.length > 1 || p.id !== own ? `Réponse de ${esc(p.name.split(' ')[0])}` : 'Tu seras là ?'));
      const row = el('div', 'quick-buttons');
      [['yes', 'Présent'], ['maybe', 'Peut-être'], ['no', 'Absent']].forEach(([s, l]) => {
        const b = btn(l, 'rsvp-btn quick ' + s, async () => {
          if (s === cur) return;
          const show = v => row.querySelectorAll('.rsvp-btn').forEach(x => x.setAttribute('aria-pressed', String(x.classList.contains(v))));
          show(s);   // affichée tout de suite ; remise à l'ancienne si l'envoi échoue
          const ok = await answer(ev.id, s, p.id);
          if (!ok) show(cur || 'aucune');
          if (ok) { if (ok !== 'queued') E.toast(`Réponse enregistrée : ${l.toLowerCase()}.`); render(root, id, true); }
        });
        b.setAttribute('aria-pressed', String(cur === s));
        row.appendChild(b);
      });
      part.appendChild(row);
      if (cur) part.appendChild(el('p', 'quick-done', `✓ Réponse enregistrée : <strong>${STATUS[cur]}</strong>. Tu peux la changer.`));
      box.appendChild(part);
    });
    box.appendChild(btn('Voir l’événement et qui vient', 'outline wide', () => E.go('agenda', ev.id)));
    root.appendChild(box);
  }

  /** Séances d'un planning à partir de celle-ci (incluse), dans l'ordre. */
  async function seriesFrom(ev) {
    if (!ev.series_id) return [ev];
    const { data } = await sb.from('team_events').select('*').eq('series_id', ev.series_id).gte('starts_at', ev.starts_at).order('starts_at');
    return data && data.length ? data : [ev];
  }
  /** Annule (ou rétablit) des événements ; les membres sont prévenus d'une annulation isolée. */
  async function setCancelled(list, cancelled, refresh) {
    const { error } = await sb.from('team_events').update({ cancelled }).in('id', list.map(x => x.id));
    if (error) return E.toast(error.message);
    if (cancelled) notify(list.length === 1 ? list[0].id : list.map(x => x.id), 'event_cancelled');
    track('event_cancel', { cancelled, count: list.length });
    E.toast(!cancelled ? 'Séance rétablie.' : list.length > 1 ? `${list.length} séances annulées, les membres sont prévenus.` : 'Annulé, les membres sont prévenus.');
    refresh();
  }
  /** Petit choix en ligne (les fenêtres du navigateur ne proposent que oui / non). */
  function choose(container, question, options) {
    const old = container.querySelector('.choice-panel'); if (old) old.remove();
    const panel = el('div', 'choice-panel', `<p>${esc(question)}</p>`);
    const row = el('div', 'row');
    options.forEach(([l, fn], i) => row.appendChild(btn(l, i === 0 ? 'primary small' : 'outline small', () => { panel.remove(); fn(); })));
    row.appendChild(btn('Retour', 'ghost small', () => panel.remove()));
    panel.appendChild(row);
    container.appendChild(panel);
  }

  /* ---------- Ajout au calendrier du téléphone (.ics) ---------- */
  function downloadIcs(ev) {
    const z = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const start = new Date(ev.meet_at || ev.starts_at), end = new Date(new Date(ev.starts_at).getTime() + (ev.kind === 'match' ? 2.5 : 1.5) * 3600e3);
    const txt = s => String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
    const team = A.team() ? A.team().name : '';
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Rugbeo//FR', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      `UID:${ev.id}@rugby-strat`, `DTSTAMP:${z(new Date())}`, `DTSTART:${z(start)}`, `DTEND:${z(end)}`,
      `SUMMARY:${txt(`${team ? team + ' · ' : ''}${KIND[ev.kind]} ${ev.kind === 'match' ? label(ev).toLowerCase() : ''}`.trim())}`,
      ev.location ? `LOCATION:${txt(ev.location)}` : '', `DESCRIPTION:${txt([ev.meet_at ? 'Rendez-vous ' + time(ev.meet_at) + ', début ' + time(ev.starts_at) : '', ev.notes].filter(Boolean).join('\n'))}`,
      ev.cancelled ? 'STATUS:CANCELLED' : '', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    a.download = `${KIND[ev.kind].toLowerCase()}-${toInputDate(ev.starts_at)}.ics`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    track('event_ics');
  }

  /* ---------- Abonnement : l'agenda de toutes mes équipes dans mon calendrier ---------- */
  async function openSubscribe(renew) {
    const body = $('#calendar-body');
    body.replaceChildren(el('p', 'muted', 'Préparation du lien…'));
    E.openModal('modal-calendar');
    const { data: token, error } = await sb.rpc('my_calendar_token', { p_renew: !!renew });
    if (error || !token) { body.replaceChildren(el('p', 'muted', window.RugbyDemo && window.RugbyDemo.isOn() ? 'Dans la démo, l’abonnement n’est pas disponible : crée ton compte pour l’essayer.' : 'Lien indisponible pour le moment : ' + esc(error ? A.errMsg(error) : 'réessaie.'))); return; }
    const https = `${(window.RUGBY_CONFIG || {}).supabaseUrl}/functions/v1/calendar?t=${token}`;
    const webcal = https.replace(/^https:/, 'webcal:');
    body.replaceChildren();
    body.appendChild(el('p', '', 'Les matchs, entraînements et rendez-vous de toutes vos équipes apparaissent dans votre calendrier, et se mettent à jour tout seuls.'));
    const links = el('div', 'cal-links');
    const link = (label, href, key) => { const a = el('a', 'btn outline wide'); a.textContent = label; a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.onclick = () => track('calendar_subscribe', { app: key }); return a; };
    links.appendChild(link('Google Agenda', 'https://calendar.google.com/calendar/render?cid=' + encodeURIComponent(webcal), 'google'));
    links.appendChild(link('iPhone, iPad, Mac', webcal, 'apple'));
    links.appendChild(link('Outlook', 'https://outlook.live.com/calendar/0/addfromweb?url=' + encodeURIComponent(https) + '&name=Rugbeo', 'outlook'));
    links.appendChild(btn('Copier le lien', 'outline wide', () => {
      track('calendar_subscribe', { app: 'copy' });
      if (navigator.clipboard) navigator.clipboard.writeText(https).then(() => E.toast('Lien copié : colle-le dans ton calendrier (« Ajouter par URL »).'), () => window.RugbyDialog.copy(https, { title: 'Lien de l’agenda' }));
      else window.RugbyDialog.copy(https, { title: 'Lien de l’agenda' });
    }));
    body.appendChild(links);
    body.appendChild(el('p', 'help', 'Google Agenda peut mettre plusieurs heures à afficher un changement ; l’appli reste à jour tout de suite.'));
    body.appendChild(el('p', 'help', 'Ce lien est personnel : ne le partage pas. Si tu l’as donné par erreur, crées-en un nouveau (l’ancien ne marchera plus).'));
    body.appendChild(btn('Nouveau lien', 'ghost small', async () => {
      if (!await window.RugbyDialog.confirm('Créer un nouveau lien ? L’ancien ne marchera plus : il faudra te réabonner dans ton calendrier.', { ok: 'Nouveau lien' })) return;
      track('calendar_renew'); openSubscribe(true);
    }));
  }

  /* ---------- Création / modification ---------- */
  let editing = null;
  function openForm(ev) {
    editing = ev || null;
    const f = $('#event-form');
    f.reset();
    $('#event-form-title').textContent = ev ? 'Modifier l’événement' : 'Nouvel événement';
    const kind = ev ? ev.kind : 'training';
    f.querySelectorAll('input[name=ev-kind]').forEach(r => { r.checked = r.value === kind; });
    const d = ev ? new Date(ev.starts_at) : nextSlot();
    $('#ev-date').value = toInputDate(d);
    $('#ev-time').value = toInputTime(d);
    $('#ev-meet').value = ev && ev.meet_at ? toInputTime(ev.meet_at) : '';
    $('#ev-title').value = ev && ev.kind !== 'match' ? ev.title : '';
    $('#ev-opponent').value = ev ? ev.opponent || '' : '';
    f.querySelectorAll('input[name=ev-home]').forEach(r => { r.checked = r.value === (ev && ev.home === false ? 'away' : 'home'); });
    $('#ev-location').value = ev ? ev.location || '' : lastLocation();
    $('#ev-notes').value = ev ? ev.notes || '' : '';
    $('#ev-recurring').checked = false;
    $('#ev-repeat').value = toInputDate(seasonEnd(d));
    document.querySelectorAll('input[name=ev-days]').forEach(c => { c.checked = +c.value === d.getDay(); });
    $('#ev-series-field').classList.toggle('hidden', !(ev && ev.series_id));
    $('#ev-apply-series').checked = false;
    // Création : prévenir par défaut ; modification : au choix (un changement d'horaire ou de lieu mérite une notification)
    $('#ev-notify').checked = !ev;
    $('#ev-notify-label').textContent = ev ? 'Prévenir l’équipe du changement (notification)' : 'Envoyer la convocation à l’équipe (notification)';
    $('#ev-error').textContent = '';
    syncKind();
    syncRecur();
    E.openModal('modal-event');
  }
  /** Fin de saison par défaut : 30 juin (de l'année suivante à partir de juillet). */
  function seasonEnd(d) { const y = d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear(); return new Date(y, 5, 30); }
  const DAY_NAMES = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  /** Dates du planning : chaque jour coché, de la date de départ jusqu'à la fin (150 séances au plus). */
  function recurDates(start, days, until) {
    const out = [];
    const d = new Date(start);
    while (d <= until && out.length < 150) { if (days.includes(d.getDay())) out.push(new Date(d)); d.setDate(d.getDate() + 1); }
    return out;
  }
  function syncRecur() {
    const on = $('#ev-recurring').checked;
    $('#ev-recur-box').classList.toggle('hidden', !on);
    if (!on) return;
    const days = [...document.querySelectorAll('input[name=ev-days]:checked')].map(c => +c.value);
    const date = $('#ev-date').value, t = $('#ev-time').value || '19:00', until = $('#ev-repeat').value;
    if (!days.length) { $('#ev-recur-help').textContent = 'Coche au moins un jour.'; return; }
    if (!date || !until) { $('#ev-recur-help').textContent = ''; return; }
    const n = recurDates(new Date(`${date}T${t}`), days, new Date(`${until}T23:59`)).length;
    const names = [1, 2, 3, 4, 5, 6, 0].filter(x => days.includes(x)).map(x => DAY_NAMES[x]);
    $('#ev-recur-help').textContent = `${plural(n, 'entraînement', 'entraînements')} : chaque ${names.join(' et ')} à ${t.replace(':', 'h')}, jusqu’au ${new Date(until).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}. Tu pourras annuler une séance (vacances, terrain gelé) en un appui.`;
  }
  ['#ev-recurring', '#ev-date', '#ev-time', '#ev-repeat'].forEach(sel => { $(sel).addEventListener('change', syncRecur); });
  document.querySelectorAll('input[name=ev-days]').forEach(c => { c.onchange = syncRecur; });
  /** Proposition par défaut : demain à 19h. */
  function nextSlot() { const d = new Date(Date.now() + 864e5); d.setHours(19, 0, 0, 0); return d; }
  const LOC_KEY = 'rugby-last-location';
  const lastLocation = () => { try { return localStorage.getItem(LOC_KEY) || ''; } catch (e) { return ''; } };
  function syncKind() {
    const kind = (document.querySelector('input[name=ev-kind]:checked') || {}).value || 'training';
    $('#ev-match-fields').classList.toggle('hidden', kind !== 'match');
    $('#ev-title-field').classList.toggle('hidden', kind === 'match');
    $('#ev-title').placeholder = kind === 'training' ? 'Entraînement' : 'Ex. Réunion, repas d’équipe, tournoi';
    $('#ev-repeat-field').classList.toggle('hidden', !!editing || kind !== 'training');
  }
  document.querySelectorAll('input[name=ev-kind]').forEach(r => { r.onchange = syncKind; });
  $('#event-form').onsubmit = async e => {
    e.preventDefault();
    const team = A.team(); if (!team) return;
    const kind = document.querySelector('input[name=ev-kind]:checked').value;
    const date = $('#ev-date').value, t = $('#ev-time').value;
    if (!date || !t) { $('#ev-error').textContent = 'Indique la date et l’heure.'; return; }
    const start = new Date(`${date}T${t}`);
    const meet = $('#ev-meet').value ? new Date(`${date}T${$('#ev-meet').value}`) : null;
    if (meet && meet > start) { $('#ev-error').textContent = 'Le rendez-vous doit être avant le début.'; return; }
    const opponent = $('#ev-opponent').value.trim();
    if (kind === 'match' && !opponent) { $('#ev-error').textContent = 'Indique l’adversaire.'; return; }
    const base = {
      team_id: team.id, kind,
      title: kind === 'match' ? 'Match' : ($('#ev-title').value.trim() || (kind === 'training' ? 'Entraînement' : 'Rendez-vous')),
      opponent: kind === 'match' ? opponent : null,
      home: kind === 'match' ? document.querySelector('input[name=ev-home]:checked').value === 'home' : null,
      location: $('#ev-location').value.trim() || null,
      notes: $('#ev-notes').value.trim() || null
    };
    try { if (base.location) localStorage.setItem(LOC_KEY, base.location); } catch (err) { /* ignore */ }
    const b = $('#ev-submit'); b.disabled = true;
    let firstId = null, n = 1;
    if (editing) {
      const { error } = await sb.from('team_events').update(Object.assign({}, base, { starts_at: start.toISOString(), meet_at: meet ? meet.toISOString() : null })).eq('id', editing.id);
      if (error) { b.disabled = false; $('#ev-error').textContent = error.message; return; }
      let extra = 0, changed = [editing.id];
      if (editing.series_id && $('#ev-apply-series').checked) {
        // Mêmes horaires, lieu et infos pour les séances suivantes ; chaque séance garde sa date
        const next = (await seriesFrom(editing)).filter(x => x.id !== editing.id);
        const at = (iso, hhmm) => { const d = new Date(iso); const [h, m] = hhmm.split(':'); d.setHours(+h, +m, 0, 0); return d.toISOString(); };
        const results = await Promise.all(next.map(x => sb.from('team_events').update({
          title: base.title, location: base.location, notes: base.notes,
          starts_at: at(x.starts_at, t), meet_at: meet ? at(x.starts_at, $('#ev-meet').value) : null
        }).eq('id', x.id)));
        const failed = results.filter(r => r.error).length;
        extra = next.length - failed;
        changed = changed.concat(next.filter((x, i) => !results[i].error).map(x => x.id));
        if (failed) E.toast(`${failed} séance(s) n’ont pas pu être modifiées.`);
      }
      b.disabled = false;
      firstId = editing.id;
      const warn = $('#ev-notify').checked;
      if (warn) report(notify(changed.length > 1 ? changed : editing.id, 'event_updated'), Object.assign({}, editing, base), 'Changement');
      else E.toast(extra ? `Séance et ${plural(extra, 'suivante modifiée', 'suivantes modifiées')}.` : 'Événement modifié.');
    } else {
      // Planning de la saison : chaque jour coché, à la même heure, jusqu'à la date de fin
      const recurring = kind === 'training' && $('#ev-recurring').checked;
      let dates = [start];
      if (recurring) {
        const days = [...document.querySelectorAll('input[name=ev-days]:checked')].map(c => +c.value);
        if (!days.length) { b.disabled = false; $('#ev-error').textContent = 'Coche au moins un jour d’entraînement.'; return; }
        if (!$('#ev-repeat').value) { b.disabled = false; $('#ev-error').textContent = 'Indique la date de fin du planning.'; return; }
        dates = recurDates(start, days, new Date(`${$('#ev-repeat').value}T23:59`));
        if (!dates.length) { b.disabled = false; $('#ev-error').textContent = 'Aucune date ne correspond : vérifie les jours et la date de fin.'; return; }
      }
      const series = dates.length > 1 ? crypto.randomUUID() : null;
      const meetDelta = meet ? start - meet : 0;
      const rows = dates.map(s => Object.assign({}, base, { id: crypto.randomUUID(), starts_at: s.toISOString(), meet_at: meet ? new Date(s - meetDelta).toISOString() : null, series_id: series, created_by: A.user().id }));
      const { error } = await sb.from('team_events').insert(rows);
      b.disabled = false;
      if (error) { $('#ev-error').textContent = error.message; return; }
      firstId = rows[0].id; n = rows.length;
      track('event_create', { kind, repeat: n });
      if ($('#ev-notify').checked) report(notify(n > 1 ? rows.map(r => r.id) : firstId, 'event_new'), rows[0], n > 1 ? `Planning (${n} entraînements)` : 'Convocation');
      else E.toast(n > 1 ? `Planning créé : ${n} entraînements.` : `${KIND[kind]} créé.`);
    }
    E.closeModal('modal-event');
    if (location.hash === '#/agenda/' + firstId) E.refreshView(); else E.go('agenda', n > 1 ? '' : firstId);
  };

  /* ---------- Vidéos (clip Veo, YouTube, Drive…) : un lien, la vidéo reste chez son hébergeur ---------- */
  /** Demande le lien ; renvoie l'adresse, '' pour retirer la vidéo, ou null si on annule. */
  async function askVideo(current, what) {
    const v = await window.RugbyDialog.prompt('Lien de la vidéo', current || '', {
      title: current ? 'Changer la vidéo' : 'Ajouter une vidéo', type: 'url', placeholder: 'https://app.veo.co/…', ok: 'Enregistrer', maxLength: 500, required: false,
      message: `Dans Veo : découpe le moment (clip), puis Partager › Copier le lien, et colle-le ici. YouTube ou Google Drive marchent aussi. ${current ? 'Vide le champ pour retirer la vidéo.' : ''}`.trim()
    });
    if (v === null || v === undefined) return null;
    const url = v.trim();
    if (!url) return '';
    if (!/^https:\/\/[^\s]+\.[^\s]+$/.test(url)) { E.toast('Colle une adresse complète qui commence par https://'); return null; }
    track('video_link', { what, host: (url.match(/^https:\/\/([^/]+)/) || [])[1] || '' });
    return url;
  }
  const openVideo = url => { track('video_open'); window.open(url, '_blank', 'noopener'); };

  /** Accueil → « Voir le programme du club » : Agenda, onglet Le club. */
  const showClub = () => { tab = 'club'; E.go('agenda'); };
  window.RugbyAgenda = { render, upcoming, roster, split, answer, remind, openForm, notify, openSubscribe, label, short, time, dayShort, showClub, askVideo, openVideo };
})();
