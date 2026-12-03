/* Messages du bureau et des coachs (migration 0037) : le club informe ses membres.
   - Destinataire : liste des messages reçus (non lus en premier), lecture, « Bien reçu », réponse privée à l'expéditeur.
   - Expéditeur (et staff de l'équipe, bureau) : « 👁 x/y ont lu », « ✓ x/y ont confirmé », listes, relance, texte pour WhatsApp,
     réponses rangées par personne, modifier, supprimer.
   - Rédaction : bureau (au nom du club ou à son nom : tout le club, équipes et/ou publics) ; staff (toute l'équipe ou des joueurs).
   Un parent reçoit les messages pour son jeune (vouvoiement). Page #/messages, détail #/messages/<id>. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const E = window.RugbyEditor;
  const A = window.RugbyAccount;
  if (!A || !A.isActive()) { window.RugbyMessages = { render: () => {}, inbox: async () => ({ unread: [], pinned: [], count: 0 }), openCompose: () => {} }; return; }
  const sb = A.sb;
  const track = (name, props) => { if (window.RugbyTrack) window.RugbyTrack.track(name, props); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = s => esc(s).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)»]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls); b.type = 'button'; b.textContent = label; b.onclick = e => { e.stopPropagation(); fn(b); }; return b; };
  const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  const when = d => { d = new Date(d); const today = new Date().toDateString() === d.toDateString(); return today ? `aujourd’hui à ${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}` : d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }); };
  const demo = () => window.RugbyDemo && window.RugbyDemo.isOn();
  const push = body => { if (sb.functions && !demo()) return sb.functions.invoke('push-notify', { body }).catch(() => null); return Promise.resolve(null); };
  const PUBLICS = [['bureau', 'Bureau'], ['staff', 'Coachs et staff'], ['joueurs', 'Joueurs'], ['parents', 'Parents']];

  // L'identifiant du compte connecté (un parent reste lui-même, même quand il agit pour un jeune)
  let authId = null;
  const me = async () => authId || (authId = ((await sb.auth.getUser()).data.user || {}).id);
  sb.auth.onAuthStateChange && sb.auth.onAuthStateChange(() => { authId = null; });
  const clubId = () => { const t = A.team(); return t && t.club_id; };
  const isBureau = () => !!(clubId() && A.isClubAdmin(clubId()));
  const canWrite = () => isBureau() || (A.isStaff() && A.team() && !A.team().notMember);

  /** Tous les messages du club que je peux lire, avec mon état de lecture (si je suis destinataire). */
  async function loadAll(club) {
    const uid = await me();
    const [{ data: msgs, error }, { data: mine }] = await Promise.all([
      sb.from('messages').select('*, sender:profiles!messages_sender_id_fkey(display_name), team:teams(name)').eq('club_id', club).order('created_at', { ascending: false }).limit(200),
      sb.from('message_recipients').select('message_id, read_at, ack_at, for_kid, kid:profiles!message_recipients_for_kid_fkey(display_name)').eq('user_id', uid)
    ]);
    if (error) throw error;
    const st = {}; (mine || []).forEach(r => { st[r.message_id] = r; });
    return (msgs || []).map(m => Object.assign(m, { me: st[m.id] || null, mineSent: m.sender_id === uid }));
  }
  /** Pour l'accueil : non lus, épinglés encore valables. */
  async function inbox(team) {
    const club = team && team.club_id;
    if (!club) return { unread: [], pinned: [], count: 0 };
    let all;
    try { all = await loadAll(club); } catch (e) { return { unread: [], pinned: [], count: 0 }; }
    const now = Date.now();
    const recv = all.filter(m => m.me);
    const unread = recv.filter(m => !m.me.read_at);
    const pinned = recv.filter(m => m.pinned && m.me.read_at && (!m.expires_at || new Date(m.expires_at) > now));
    return { unread, pinned, count: unread.length };
  }
  const fromLabel = m => m.as_club ? `Bureau · ${esc((A.clubs() || []).find(c => c.id === m.club_id)?.name || 'club')}` : `${esc((m.sender && m.sender.display_name) || 'Membre')}${m.team ? ' · ' + esc(m.team.name) : ''}`;

  /* ---------- Page Messages ---------- */
  let seq = 0, tab = 'recus';
  async function render(root, id) {
    const my = ++seq;
    root.replaceChildren(el('p', 'muted', 'Chargement…'));
    const team = A.team();
    if (!team || !team.club_id) { root.replaceChildren(el('div', 'soon-card', '<h2>Messages</h2><p>Rejoins ton club pour recevoir ses messages.</p>')); return; }
    if (id) return renderOne(root, id, my);
    let all;
    try { all = await loadAll(team.club_id); } catch (e) { if (my === seq) root.replaceChildren(window.RugbyOffline && window.RugbyOffline.isNetwork(e) ? window.RugbyOffline.card(() => render(root)) : el('p', 'library-empty', 'Erreur : ' + esc(A.errMsg(e)))); return; }
    if (my !== seq) return;
    root.replaceChildren();
    track('messages_open');
    const received = all.filter(m => m.me).sort((a, b) => (!a.me.read_at === !b.me.read_at ? 0 : a.me.read_at ? 1 : -1) || new Date(b.created_at) - new Date(a.created_at));
    const managed = all.filter(m => !m.me);
    const bar = el('div', 'page-bar');
    const tabs = el('div', 'tabs small');
    const unread = received.filter(m => !m.me.read_at).length;
    [['recus', 'Reçus' + (unread ? ` (${unread})` : '')]].concat(managed.length || canWrite() ? [['envoyes', 'Envoyés']] : []).forEach(([k, l]) => {
      const b = el('button', 'tab' + (tab === k ? ' active' : '')); b.type = 'button'; b.textContent = l; b.onclick = () => { tab = k; render(root); }; tabs.appendChild(b);
    });
    bar.appendChild(tabs);
    const acts = el('div', 'page-actions');
    if (canWrite()) acts.appendChild(btn('+ Nouveau message', 'primary small', () => openCompose(null, () => { tab = 'envoyes'; render(root); })));
    bar.appendChild(acts);
    root.appendChild(bar);
    const list = el('div', 'msg-list'); root.appendChild(list);
    const shown = tab === 'envoyes' ? managed : received;
    if (!shown.length) {
      list.appendChild(el('div', 'soon-card msg-empty', tab === 'envoyes'
        ? '<h2>Aucun message envoyé</h2><p>Informe ton équipe ou tout le club : chacun le reçoit sur son téléphone et tu vois qui l’a lu.</p>'
        : '<h2>Aucun message</h2><p>Les messages du bureau et de tes coachs arrivent ici.</p>'));
      return;
    }
    if (tab === 'envoyes') {
      const stats = await Promise.all(shown.map(m => sb.rpc('message_stats', { p_message: m.id }).then(r => r.data || []).catch(() => [])));
      if (my !== seq) return;
      shown.forEach((m, i) => list.appendChild(row(m, stats[i])));
    } else shown.forEach(m => list.appendChild(row(m)));
  }
  function row(m, stats) {
    const r = el('button', 'msg-row' + (m.me && !m.me.read_at ? ' unread' : ''));
    r.type = 'button';
    const tags = [m.pinned ? '<span class="msg-tag">Épinglé</span>' : '', m.attachment_path ? '<span class="msg-tag">Pièce jointe</span>' : '', m.me && m.me.for_kid ? `<span class="msg-tag kid">Pour ${esc((m.me.kid && m.me.kid.display_name) || 'votre jeune')}</span>` : ''].join('');
    const info = stats ? `<span class="msg-stat">👁 ${stats.filter(s => s.read_at).length}/${stats.length} ont lu${m.require_ack ? ` · ✓ ${stats.filter(s => s.ack_at).length}/${stats.length} ont confirmé` : ''}${stats.some(s => s.replies) ? ` · 💬 ${stats.reduce((n, s) => n + s.replies, 0)}` : ''}</span>` : '';
    r.innerHTML = `<span class="msg-dot" aria-hidden="true"></span><span class="msg-main"><span class="msg-from">${fromLabel(m)} · ${when(m.created_at)}</span><strong class="msg-title">${esc(m.title)}</strong><span class="msg-excerpt">${esc(m.body.slice(0, 140))}</span>${info}${tags ? `<span class="msg-tags">${tags}</span>` : ''}</span>`;
    if (m.me && !m.me.read_at) r.setAttribute('aria-label', 'Non lu : ' + m.title);
    r.onclick = () => E.go('messages', m.id);
    return r;
  }

  /* ---------- Un message ---------- */
  async function renderOne(root, id, my) {
    const uid = await me();
    const { data: m, error } = await sb.from('messages').select('*, sender:profiles!messages_sender_id_fkey(display_name), team:teams(name)').eq('id', id).maybeSingle();
    if (my !== seq) return;
    if (error || !m) { root.replaceChildren(el('p', 'library-empty', 'Ce message n’existe plus.'), btn('‹ Retour aux messages', 'outline', () => E.go('messages'))); return; }
    const { data: mine } = await sb.from('message_recipients').select('read_at, ack_at, for_kid, kid:profiles!message_recipients_for_kid_fkey(display_name)').eq('message_id', id).eq('user_id', uid).maybeSingle();
    if (mine && !mine.read_at && !demo()) { sb.rpc('mark_message_read', { p_message: id }).then(() => { if (window.RugbyHub && window.RugbyHub.refreshBadges) window.RugbyHub.refreshBadges(); }); }
    if (my !== seq) return;
    root.replaceChildren();
    root.appendChild(btn('‹ Messages', 'link back-link', () => E.go('messages')));
    const card = el('article', 'msg-card');
    if (mine && mine.for_kid) card.appendChild(el('p', 'msg-kid', `Message pour votre enfant ${esc((mine.kid && mine.kid.display_name) || '')}`));
    card.appendChild(el('p', 'msg-from', `${fromLabel(m)} · ${when(m.created_at)}${m.edited_at ? ' · modifié' : ''}`));
    card.appendChild(el('h2', 'msg-h', esc(m.title)));
    if (m.body) card.appendChild(el('p', 'msg-body', linkify(m.body)));
    if (m.attachment_path) card.appendChild(attachment(m));
    if (m.expires_at) card.appendChild(el('p', 'muted small', `Visible sur l’accueil jusqu’au ${new Date(m.expires_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`));
    root.appendChild(card);
    if (mine && m.require_ack) {
      const ack = el('div', 'msg-ack');
      if (mine.ack_at) ack.appendChild(el('p', 'msg-acked', `✓ Bien reçu, confirmé ${when(mine.ack_at)}`));
      else ack.appendChild(btn('Bien reçu', 'primary', async b => {
        b.disabled = true;
        if (!demo()) { const { error: e } = await sb.rpc('ack_message', { p_message: id }); if (e) { b.disabled = false; return E.toast(A.errMsg(e)); } }
        track('message_ack'); E.toast('Merci, c’est confirmé.'); render(root, id);
      }));
      root.appendChild(ack);
    }
    if (mine) return thread(root, m, uid, uid, mine.for_kid ? 'vous' : 'tu');
    // Expéditeur, staff de l'équipe, bureau
    return manage(root, m, uid);
  }
  /** Pièce jointe : image affichée, PDF à ouvrir (lien temporaire). */
  function attachment(m) {
    const box = el('div', 'msg-file');
    box.appendChild(el('p', 'muted small', 'Chargement de la pièce jointe…'));
    sb.storage.from('message-files').createSignedUrl(m.attachment_path, 3600).then(({ data, error }) => {
      box.replaceChildren();
      if (error || !data) { box.appendChild(el('p', 'muted small', 'Pièce jointe indisponible.')); return; }
      if (/^image\//.test(m.attachment_type)) { const img = el('img'); img.src = data.signedUrl; img.alt = m.attachment_name || 'Image jointe'; img.className = 'msg-img'; box.appendChild(img); }
      const a = el('a', 'btn outline small', /pdf/.test(m.attachment_type) ? `📄 Ouvrir ${esc(m.attachment_name || 'le PDF')}` : 'Ouvrir l’image en grand');
      a.href = data.signedUrl; a.target = '_blank'; a.rel = 'noopener';
      box.appendChild(a);
    });
    return box;
  }
  /** Fil privé : les réponses entre un destinataire et l'expéditeur (et le staff de l'équipe pour un message de coach). */
  async function thread(root, m, uid, threadUser, voice) {
    const box = el('section', 'msg-thread');
    const { data: replies } = await sb.from('message_replies').select('id, author_id, body, created_at, author:profiles!message_replies_author_id_fkey(display_name)').eq('message_id', m.id).eq('thread_user', threadUser).order('created_at');
    (replies || []).forEach(r => box.appendChild(el('div', 'msg-reply' + (r.author_id === uid ? ' mine' : ''), `<span class="msg-from">${r.author_id === uid ? (voice === 'vous' ? 'Vous' : 'Toi') : esc((r.author && r.author.display_name) || 'Membre')} · ${when(r.created_at)}</span><p>${linkify(r.body)}</p>`)));
    const isRecipient = threadUser === uid;
    if (isRecipient && !m.allow_replies) { box.appendChild(el('p', 'muted small', 'Message d’information : pas de réponse possible.')); root.appendChild(box); return; }
    const form = el('form', 'msg-reply-form');
    const ta = el('textarea', 'admin-textarea'); ta.rows = 3; ta.maxLength = 2000; ta.id = 'msg-reply-' + threadUser;
    ta.placeholder = isRecipient ? (voice === 'vous' ? 'Votre réponse (seul l’expéditeur la verra)' : 'Ta réponse (seul l’expéditeur la verra)') : 'Répondre à cette personne (elle seule le verra)';
    ta.setAttribute('aria-label', ta.placeholder);
    const send = el('button', 'btn primary small', 'Envoyer'); send.type = 'submit';
    form.append(ta, send);
    form.onsubmit = async e => {
      e.preventDefault();
      const body = ta.value.trim(); if (!body) return;
      if (demo()) return E.toast('Mode démo : rien n’est envoyé.');
      send.disabled = true;
      const { data: rid, error } = await sb.rpc('reply_message', { p_message: m.id, p_thread: threadUser, p_body: body });
      send.disabled = false;
      if (error) return E.toast(A.errMsg(error));
      push({ kind: 'message_reply', reply_id: rid });
      track('message_reply', { from: isRecipient ? 'destinataire' : 'expediteur' });
      E.toast(isRecipient ? 'Réponse envoyée.' : 'Réponse envoyée à cette personne.');
      render($('#hub-messages'), m.id);
    };
    box.appendChild(form);
    root.appendChild(box);
  }
  /** Suivi pour l'expéditeur, le staff de l'équipe et le bureau. */
  async function manage(root, m, uid) {
    const { data: stats } = await sb.rpc('message_stats', { p_message: m.id });
    const list = stats || [];
    const read = list.filter(s => s.read_at), notRead = list.filter(s => !s.read_at), acked = list.filter(s => s.ack_at);
    const name = s => esc(s.display_name) + (s.kid_name ? ` <small>(pour ${esc(s.kid_name)})</small>` : '');
    const box = el('section', 'msg-stats');
    box.appendChild(el('div', 'msg-counts', `<span>👁 <strong>${read.length}/${list.length}</strong> ont lu</span>${m.require_ack ? `<span>✓ <strong>${acked.length}/${list.length}</strong> ont confirmé</span>` : ''}`));
    const det = (title, people, open) => { const d = el('details', 'msg-who'); if (open) d.open = true; d.appendChild(el('summary', '', `${title} (${people.length})`)); d.appendChild(el('p', 'small', people.length ? people.map(name).join(', ') : '—')); return d; };
    box.appendChild(det('Pas encore lu', notRead, notRead.length && notRead.length <= 12));
    box.appendChild(det('Ont lu', read, false));
    if (m.require_ack) box.appendChild(det('Pas encore confirmé', list.filter(s => !s.ack_at), false));
    const acts = el('div', 'msg-actions');
    if (notRead.length) acts.appendChild(btn(`Relancer ${notRead.length > 1 ? 'les ' + notRead.length + ' personnes' : 'la personne'} qui n’ont pas lu`, 'primary small', async () => {
      const res = await push({ kind: 'message_reminder', message_id: m.id });
      track('message_remind', { n: notRead.length });
      const sent = res && res.data && res.data.sent;
      E.toast(sent ? `Relance envoyée sur ${plural(sent, 'téléphone', 'téléphones')}. Ceux qui n’ont pas activé les notifications : envoie aussi le message sur WhatsApp.` : 'Personne n’a pu être relancé par notification : envoie le message sur WhatsApp.');
    }));
    acts.appendChild(btn('Copier pour WhatsApp', 'outline small', () => {
      const link = `${location.origin}${location.pathname}#/messages/${m.id}`;
      const text = `📣 ${m.title}\n\n${m.body}${m.body ? '\n\n' : ''}À lire (et confirmer) dans Rugbeo : ${link}`;
      const ok = () => E.toast('Message copié : colle-le dans le groupe WhatsApp.');
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, () => window.RugbyDialog.copy(text)); else window.RugbyDialog.copy(text);
      track('message_whatsapp');
    }));
    if (m.sender_id === uid) acts.appendChild(btn('Modifier', 'outline small', () => openCompose(m, () => render($('#hub-messages'), m.id))));
    if (m.sender_id === uid || isBureau()) acts.appendChild(btn('Supprimer', 'outline small danger', async () => {
      if (!await window.RugbyDialog.confirm(`Supprimer « ${m.title} » ? Il disparaît chez tous les destinataires, avec les réponses.`, { title: 'Supprimer le message', ok: 'Supprimer', danger: true })) return;
      if (demo()) return E.toast('Mode démo : rien n’est supprimé.');
      if (m.attachment_path && m.sender_id === uid) await sb.storage.from('message-files').remove([m.attachment_path]).catch(() => {});
      const { error } = await sb.from('messages').delete().eq('id', m.id);
      if (error) return E.toast(A.errMsg(error));
      track('message_delete'); E.toast('Message supprimé.'); tab = 'envoyes'; E.go('messages');
    }));
    box.appendChild(acts);
    root.appendChild(box);
    // Réponses rangées par personne (l'expéditeur et le staff de l'équipe les voient ; le bureau seulement s'il a envoyé le message)
    const { data: replies } = await sb.from('message_replies').select('thread_user').eq('message_id', m.id);
    const threads = [...new Set((replies || []).map(r => r.thread_user))];
    if (threads.length) {
      root.appendChild(el('h3', 'club-h3', `Réponses <span class="muted">${plural(threads.length, 'personne', 'personnes')}</span>`));
      for (const t of threads) {
        const s = list.find(x => x.user_id === t);
        root.appendChild(el('h4', 'msg-thread-h', s ? name(s) : 'Membre'));
        await thread(root, m, uid, t, 'tu');
      }
    } else if (m.allow_replies) root.appendChild(el('p', 'muted small', 'Pas encore de réponse. Les réponses n’arrivent qu’à toi' + (m.team_id ? ' et au staff de l’équipe.' : '.')));
  }

  /* ---------- Rédaction ---------- */
  let draft = null;
  async function openCompose(edit, onDone) {
    if (demo()) return E.toast('Mode démo : rien n’est envoyé.');
    const team = A.team(), club = (A.clubs() || []).find(c => c.id === team.club_id);
    const bureau = isBureau(), staff = A.isStaff() && !team.notMember;
    draft = { edit, onDone, file: null };
    $('#msg-compose-title').textContent = edit ? 'Modifier le message' : 'Nouveau message';
    const body = $('#msg-compose-body'); body.replaceChildren();
    const form = el('form', 'form event-form msg-form'); form.id = 'msg-form';
    if (!edit) {
      // Envoyer en tant que : au nom du club, à mon nom (bureau), comme coach de l'équipe (staff)
      const asOpts = [];
      if (bureau) { asOpts.push(['club', `Bureau de ${club ? club.name : 'mon club'} (au nom du club)`]); asOpts.push(['bureau-moi', 'Moi, membre du bureau (à mon nom)']); }
      if (staff) asOpts.push(['team', `Moi, staff de « ${team.name} »`]);
      const as = el('select', 'select'); as.id = 'msg-as';
      asOpts.forEach(([v, l]) => { const o = el('option'); o.value = v; o.textContent = l; as.appendChild(o); });
      const asLabel = el('label', '', 'Envoyer en tant que'); asLabel.appendChild(as);
      if (asOpts.length > 1) form.appendChild(asLabel);
      const who = el('div', 'msg-who-box'); form.appendChild(who);
      const drawWho = async () => {
        who.replaceChildren();
        if (as.value === 'team') {
          who.appendChild(el('span', 'profile-label', 'Destinataires'));
          const { data } = await sb.from('team_members').select('user_id, role, plays, profiles!team_members_user_profile_fk(display_name)').eq('team_id', team.id).eq('status', 'active');
          const members = (data || []).map(x => ({ id: x.user_id, name: (x.profiles && x.profiles.display_name) || 'Membre', role: x.role })).sort((a, b) => a.name.localeCompare(b.name));
          const all = el('label', 'check'); all.innerHTML = `<input type="checkbox" id="msg-all" checked> Toute l’équipe (${members.length})`; who.appendChild(all);
          const pick = picker(members.map(p => ({ id: p.id, name: p.name, sub: p.role !== 'player' ? 'staff' : '' })));
          pick.classList.add('hidden');
          who.appendChild(pick);
          all.querySelector('input').onchange = e => pick.classList.toggle('hidden', e.target.checked);
        } else {
          who.appendChild(el('span', 'profile-label', 'Destinataires'));
          const teams = (A.teams() || []).filter(t => t.club_id === team.club_id && !t.who);
          const { data: clubTeams } = await sb.from('teams').select('id, name').eq('club_id', team.club_id).order('name');
          const chips = el('div', 'day-chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Équipes');
          chips.innerHTML = `<label><input type="checkbox" name="msg-team" value="all" checked><span>Tout le club</span></label>` + (clubTeams || teams).map(t => `<label><input type="checkbox" name="msg-team" value="${esc(t.id)}"><span>${esc(t.name)}</span></label>`).join('');
          who.appendChild(chips);
          const pubs = el('div', 'day-chips'); pubs.setAttribute('role', 'group'); pubs.setAttribute('aria-label', 'Publics');
          pubs.innerHTML = PUBLICS.map(([v, l]) => `<label><input type="checkbox" name="msg-public" value="${v}"><span>${l}</span></label>`).join('');
          const groups = el('div', 'msg-groups');
          groups.appendChild(el('span', 'muted small', 'Et seulement ces publics (facultatif, cumulables) :'));
          groups.appendChild(pubs);
          who.appendChild(groups);
          // Ou des personnes précises du club (cases à cocher, recherche)
          const choose = el('label', 'check'); choose.innerHTML = '<input type="checkbox" id="msg-choose"> Choisir des personnes précises';
          who.appendChild(choose);
          const holder = el('div', 'msg-pick-holder hidden'); who.appendChild(holder);
          choose.querySelector('input').onchange = async e => {
            const on = e.target.checked;
            chips.classList.toggle('hidden', on); groups.classList.toggle('hidden', on); holder.classList.toggle('hidden', !on);
            if (on && !holder.firstChild) {
              holder.appendChild(el('p', 'muted small', 'Chargement des membres du club…'));
              const { data, error } = await sb.rpc('club_people', { p_club: team.club_id });
              holder.replaceChildren(error ? el('p', 'form-error', A.errMsg(error)) : picker((data || []).map(p => ({ id: p.user_id, name: p.display_name, sub: [p.kind === 'joueur' ? '' : p.kind, p.teams].filter(Boolean).join(' · ') }))));
            }
          };
          const allBox = chips.querySelector('input[value="all"]');
          chips.querySelectorAll('input').forEach(c => c.addEventListener('change', () => {
            if (c === allBox && c.checked) chips.querySelectorAll('input:not([value="all"])').forEach(x => { x.checked = false; });
            else if (c !== allBox && c.checked) allBox.checked = false;
            if (!chips.querySelector('input:checked')) allBox.checked = true;
          }));
        }
      };
      as.onchange = drawWho;
      await drawWho();
    }
    const title = el('input'); title.id = 'msg-title'; title.maxLength = 120; title.required = true; title.placeholder = 'Ex. Changement de terrain samedi';
    const tl = el('label', '', 'Titre'); tl.appendChild(title); form.appendChild(tl);
    const text = el('textarea', 'admin-textarea'); text.id = 'msg-text'; text.rows = 6; text.maxLength = 5000; text.placeholder = 'Ton message (les liens deviennent cliquables)';
    const xl = el('label', '', 'Message'); xl.appendChild(text); form.appendChild(xl);
    if (!edit) {
      const file = el('input'); file.type = 'file'; file.id = 'msg-file'; file.accept = 'image/jpeg,image/png,image/webp,application/pdf';
      const fl = el('label', '', 'Pièce jointe (facultatif : image ou PDF, 5 Mo au plus)'); fl.appendChild(file); form.appendChild(fl);
      const fileInfo = el('p', 'muted small'); form.appendChild(fileInfo);
      file.onchange = async () => {
        draft.file = null; fileInfo.textContent = '';
        const f = file.files[0]; if (!f) return;
        if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.type)) { fileInfo.textContent = 'Seulement une image (JPEG, PNG, WebP) ou un PDF.'; file.value = ''; return; }
        const ready = /^image\//.test(f.type) && f.size > 1.5e6 ? await shrink(f) : f;
        if (ready.size > 5 * 1024 * 1024) { fileInfo.textContent = 'Fichier trop lourd : 5 Mo au plus.'; file.value = ''; return; }
        draft.file = { blob: ready, name: f.name.replace(/[^\w.\- ]+/g, '_').slice(-80), type: ready.type || f.type };
        fileInfo.textContent = `${f.name} · ${Math.round(ready.size / 1024)} Ko`;
      };
    }
    const opts = el('fieldset', 'msg-opts'); opts.appendChild(el('legend', '', 'Options'));
    opts.insertAdjacentHTML('beforeend', `
      <label class="check"><input type="checkbox" id="msg-pin"> Épingler sur l’accueil</label>
      <label class="msg-exp">Disparaît de l’accueil le<input type="date" id="msg-expires"></label>
      <label class="check"><input type="checkbox" id="msg-ack"> Demander une confirmation (« Bien reçu »)</label>
      <label class="check"><input type="checkbox" id="msg-replies" checked> Autoriser les réponses (privées, vers toi)</label>`);
    form.appendChild(opts);
    const err = el('p', 'form-error'); err.setAttribute('role', 'alert'); form.appendChild(err);
    const submit = el('button', 'btn primary wide', edit ? 'Enregistrer' : 'Envoyer'); submit.type = 'submit'; form.appendChild(submit);
    body.appendChild(form);
    if (edit) {
      title.value = edit.title; text.value = edit.body;
      form.querySelector('#msg-pin').checked = edit.pinned; form.querySelector('#msg-ack').checked = edit.require_ack; form.querySelector('#msg-replies').checked = edit.allow_replies;
      if (edit.expires_at) form.querySelector('#msg-expires').value = edit.expires_at.slice(0, 10);
    }
    form.onsubmit = async e => {
      e.preventDefault(); err.textContent = '';
      if (!title.value.trim()) { err.textContent = 'Donne un titre au message.'; return; }
      const exp = form.querySelector('#msg-expires').value;
      const common = { pinned: form.querySelector('#msg-pin').checked, expires: exp ? new Date(exp + 'T23:59:00').toISOString() : null, ack: form.querySelector('#msg-ack').checked, replies: form.querySelector('#msg-replies').checked };
      submit.disabled = true;
      try {
        if (edit) {
          const { error } = await sb.from('messages').update({ title: title.value.trim(), body: text.value.trim(), pinned: common.pinned, expires_at: common.expires, require_ack: common.ack, allow_replies: common.replies, edited_at: new Date().toISOString() }).eq('id', edit.id);
          if (error) throw error;
          track('message_edit'); E.toast('Message modifié.');
        } else {
          const as = (form.querySelector('#msg-as') || {}).value || (bureau ? 'club' : 'team');
          let teams = null, publics = null, members = null;
          if (as === 'team') {
            if (!form.querySelector('#msg-all').checked) { members = [...form.querySelectorAll('input[name="msg-member"]:checked')].map(c => c.value); if (!members.length) throw new Error('Choisis au moins un destinataire.'); }
          } else {
            if (form.querySelector('#msg-choose') && form.querySelector('#msg-choose').checked) {
              members = [...form.querySelectorAll('input[name="msg-member"]:checked')].map(c => c.value);
              if (!members.length) throw new Error('Coche au moins une personne.');
            } else {
              const t = [...form.querySelectorAll('input[name="msg-team"]:checked')].map(c => c.value).filter(v => v !== 'all');
              teams = t.length ? t : null;
              const p = [...form.querySelectorAll('input[name="msg-public"]:checked')].map(c => c.value);
              publics = p.length ? p : null;
            }
          }
          // Pièce jointe : déposée dans son dossier avant l'envoi
          let path = null;
          if (draft.file) {
            const uid = await me();
            path = `${uid}/${crypto.randomUUID()}-${draft.file.name}`;
            const { error: upErr } = await sb.storage.from('message-files').upload(path, draft.file.blob, { contentType: draft.file.type, upsert: false });
            if (upErr) throw upErr;
          }
          const { data, error } = await sb.rpc('send_message', {
            p_club: team.club_id, p_team: as === 'team' ? team.id : null, p_as_club: as === 'club', p_title: title.value.trim(), p_body: text.value.trim(),
            p_teams: teams, p_publics: publics, p_members: members, p_pinned: common.pinned, p_expires: common.expires, p_ack: common.ack, p_replies: common.replies,
            p_attachment_path: path, p_attachment_name: draft.file ? draft.file.name : null, p_attachment_type: draft.file ? draft.file.type : null
          });
          if (error) { if (path) sb.storage.from('message-files').remove([path]).catch(() => {}); throw error; }
          push({ kind: 'message_new', message_id: data.id });
          track('message_send', { as, teams: teams ? teams.length : 0, publics: publics ? publics.join(',') : '', members: members ? members.length : 0, file: !!path, ack: common.ack });
          E.toast(`Message envoyé à ${plural(data.recipients, 'personne', 'personnes')}.`);
        }
        E.closeModal('modal-message');
        if (draft.onDone) draft.onDone();
      } catch (ex) { err.textContent = A.errMsg(ex) || ex.message; }
      finally { submit.disabled = false; }
    };
    E.openModal('modal-message');
  }
  /** Liste de personnes à cocher, avec recherche et compteur ; cases name="msg-member". */
  function picker(people) {
    const box = el('div', 'msg-pick');
    const search = el('input'); search.type = 'search'; search.placeholder = 'Rechercher un nom…'; search.className = 'msg-search'; search.setAttribute('aria-label', 'Rechercher un membre');
    const count = el('span', 'muted small msg-count', '0 personne choisie');
    const list = el('div', 'msg-pick-list');
    people.forEach(p => {
      const l = el('label', 'check'); l.dataset.q = (p.name + ' ' + (p.sub || '')).toLowerCase();
      l.innerHTML = `<input type="checkbox" name="msg-member" value="${esc(p.id)}"> <span>${esc(p.name)}${p.sub ? ` <small class="muted">${esc(p.sub)}</small>` : ''}</span>`;
      list.appendChild(l);
    });
    const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    search.oninput = () => { const q = norm(search.value.trim()); list.querySelectorAll('label').forEach(l => { l.hidden = !!q && !norm(l.dataset.q).includes(q); }); };
    list.onchange = () => { const n = list.querySelectorAll('input:checked').length; count.textContent = `${n} personne${n > 1 ? 's' : ''} choisie${n > 1 ? 's' : ''}`; };
    box.append(search, count, list);
    return box;
  }
  /** Photo trop lourde : réduite à 1600 px de large, en JPEG. */
  function shrink(f) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(b => resolve(b || f), 'image/jpeg', 0.85);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => resolve(f);
      img.src = URL.createObjectURL(f);
    });
  }

  window.RugbyMessages = { render, inbox, openCompose, canWrite };
})();
