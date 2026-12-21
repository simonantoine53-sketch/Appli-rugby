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
    const chat = window.RugbyChat ? await window.RugbyChat.unread() : 0;
    return { unread, pinned, chat, count: unread.length + chat };
  }
  const fromLabel = m => m.as_club ? `Bureau · ${esc((A.clubs() || []).find(c => c.id === m.club_id)?.name || 'club')}` : `${esc((m.sender && m.sender.display_name) || 'Membre')}${m.team ? ' · ' + esc(m.team.name) : ''}`;

  /* ---------- Page Messages ---------- */
  let seq = 0, tab = 'recus';
  async function render(root, id) {
    const my = ++seq;
    root.replaceChildren(el('p', 'muted', 'Chargement…'));
    const team = A.team();
    if (!team || !team.club_id) { root.replaceChildren(el('div', 'soon-card', '<h2>Messages</h2><p>Rejoins ton club pour recevoir ses messages.</p>')); return; }
    const C = window.RugbyChat;
    if (id && id.startsWith('d-') && C) { tab = 'discussions'; return C.renderConv(root, id.slice(2)); }
    if (id === 'discussions') tab = 'discussions';
    else if (id) return renderOne(root, id, my);
    else if (tab === 'discussions') tab = 'recus';
    if (C) C.leave();
    const chatSt = C ? await C.status(team.club_id) : null;
    const chatTab = !!(chatSt && C.canUse(chatSt));
    if (my !== seq) return;
    let all;
    if (tab === 'discussions' && !chatTab && !isBureau()) tab = 'recus';
    try { all = await loadAll(team.club_id); } catch (e) { if (my === seq) root.replaceChildren(window.RugbyOffline && window.RugbyOffline.isNetwork(e) ? window.RugbyOffline.card(() => render(root)) : el('p', 'library-empty', 'Erreur : ' + esc(A.errMsg(e)))); return; }
    if (my !== seq) return;
    root.replaceChildren();
    track('messages_open');
    const received = all.filter(m => m.me).sort((a, b) => (!a.me.read_at === !b.me.read_at ? 0 : a.me.read_at ? 1 : -1) || new Date(b.created_at) - new Date(a.created_at));
    const managed = all.filter(m => !m.me);
    const bar = el('div', 'page-bar');
    const tabs = el('div', 'tabs small');
    const unread = received.filter(m => !m.me.read_at).length;
    const chatUnread = chatTab ? await C.unread() : 0;
    if (my !== seq) return;
    [['recus', 'Reçus' + (unread ? ` (${unread})` : '')]].concat(managed.length || canWrite() ? [['envoyes', 'Envoyés']] : [], chatTab || (chatSt && chatSt.enabled === false && isBureau()) ? [['discussions', 'Discussions' + (chatUnread ? ` (${chatUnread})` : '')]] : []).forEach(([k, l]) => {
      const b = el('button', 'tab' + (tab === k ? ' active' : '')); b.type = 'button'; b.textContent = l;
      b.onclick = () => { if (k === 'discussions') return E.go('messages', 'discussions'); tab = k; if (location.hash !== '#/messages') E.go('messages'); else render(root); };
      tabs.appendChild(b);
    });
    bar.appendChild(tabs);
    const acts = el('div', 'page-actions');
    if (tab === 'discussions') { root.appendChild(bar); const box = el('div', 'chat-box'); root.appendChild(box); return C.renderList(box, team.club_id, isBureau()); }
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
      // Lus / confirmés / réponses de tous les messages en une seule requête (avant : une par message)
      const { data: st } = await sb.rpc('message_stats_many', { p_messages: shown.map(m => m.id) }).then(r => r, () => ({ data: [] }));
      if (my !== seq) return;
      const byId = {}; (st || []).forEach(x => { byId[x.message_id] = x; });
      shown.forEach(m => list.appendChild(row(m, byId[m.id] || { total: 0, read: 0, acked: 0, replies: 0 })));
    } else shown.forEach(m => list.appendChild(row(m)));
  }
  function row(m, stats) {
    const r = el('button', 'msg-row' + (m.me && !m.me.read_at ? ' unread' : ''));
    r.type = 'button';
    const tags = [m.pinned ? '<span class="msg-tag">Épinglé</span>' : '', m.attachment_path ? '<span class="msg-tag">Pièce jointe</span>' : '', m.me && m.me.for_kid ? `<span class="msg-tag kid">Pour ${esc((m.me.kid && m.me.kid.display_name) || 'votre jeune')}</span>` : ''].join('');
    const info = stats ? `<span class="msg-stat">👁 ${stats.read}/${stats.total} ont lu${m.require_ack ? ` · ✓ ${stats.acked}/${stats.total} ont confirmé` : ''}${stats.replies ? ` · 💬 ${stats.replies}` : ''}</span>` : '';
    r.innerHTML = `<span class="msg-dot" aria-hidden="true"></span><span class="msg-main"><span class="msg-from">${fromLabel(m)} · ${when(m.created_at)}</span><strong class="msg-title">${esc(m.title)}</strong><span class="msg-excerpt">${esc(m.body.slice(0, 140))}</span>${info}${tags ? `<span class="msg-tags">${tags}</span>` : ''}</span>`;
    if (m.me && !m.me.read_at) r.setAttribute('aria-label', 'Non lu : ' + m.title);
    r.onclick = () => E.go('messages', m.id);
    return r;
  }

  /* ---------- Un message (présenté comme une conversation) ---------- */
  /** Appui long (téléphone) ou clic droit (ordinateur) : menu d'actions. */
  function onHold(node, items, title) {
    const open = () => { const list = items().filter(Boolean); if (list.length) window.RugbySelect.openMenu(node, list, title); };
    node.addEventListener('contextmenu', e => { e.preventDefault(); open(); });
    let timer = null, start = null;
    node.addEventListener('touchstart', e => { start = e.touches[0]; timer = setTimeout(() => { timer = null; if (navigator.vibrate) navigator.vibrate(10); open(); }, 480); }, { passive: true });
    const stop = () => { if (timer) clearTimeout(timer); timer = null; };
    node.addEventListener('touchmove', e => { if (start && Math.hypot(e.touches[0].clientX - start.clientX, e.touches[0].clientY - start.clientY) > 10) stop(); }, { passive: true });
    node.addEventListener('touchend', stop); node.addEventListener('touchcancel', stop);
    node.classList.add('holdable');
  }
  const copyText = (text, msg) => { const ok = () => E.toast(msg || 'Copié.'); if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, () => window.RugbyDialog.copy(text)); else window.RugbyDialog.copy(text); };
  const timeOf = d => { d = new Date(d); return `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}`; };

  async function renderOne(root, id, my) {
    const uid = await me();
    const { data: m, error } = await sb.from('messages').select('*, sender:profiles!messages_sender_id_fkey(display_name), team:teams(name)').eq('id', id).maybeSingle();
    if (my !== seq) return;
    if (error || !m) { root.replaceChildren(el('p', 'library-empty', 'Ce message n’existe plus.'), btn('‹ Retour aux messages', 'outline', () => E.go('messages'))); return; }
    const { data: mine } = await sb.from('message_recipients').select('read_at, ack_at, for_kid, kid:profiles!message_recipients_for_kid_fkey(display_name)').eq('message_id', id).eq('user_id', uid).maybeSingle();
    if (mine && !mine.read_at && !demo()) { sb.rpc('mark_message_read', { p_message: id }).then(() => { if (window.RugbyHub && window.RugbyHub.refreshBadges) window.RugbyHub.refreshBadges(); }); }
    const stats = mine ? null : ((await sb.rpc('message_stats', { p_message: m.id })).data || []);
    if (my !== seq) return;
    root.replaceChildren();
    const head = el('div', 'chat-head');
    head.appendChild(btn('‹', 'link chat-back', () => E.go('messages'))).setAttribute('aria-label', 'Retour aux messages');
    head.appendChild(el('div', 'chat-head-main', `<strong>${esc(m.title)}</strong><span class="muted small">${fromLabel(m)}</span>`));
    root.appendChild(head);
    const view = el('div', 'chat-view'); root.appendChild(view);
    view.appendChild(el('p', 'chat-day', when(m.created_at)));
    const card = el('article', 'msg-card bubble ' + (mine ? 'theirs' : 'mine'));
    if (mine && mine.for_kid) card.appendChild(el('p', 'msg-kid', `Message pour votre enfant ${esc((mine.kid && mine.kid.display_name) || '')}`));
    card.appendChild(el('p', 'msg-from', `${fromLabel(m)}${m.pinned ? ' · 📌 épinglé' : ''}`));
    card.appendChild(el('h2', 'msg-h', esc(m.title)));
    if (m.body) card.appendChild(el('p', 'msg-body', linkify(m.body)));
    if (m.attachment_path) card.appendChild(attachment(m));
    card.appendChild(el('span', 'bubble-time', `${timeOf(m.created_at)}${m.edited_at ? ' · modifié' : ''}`));
    view.appendChild(card);
    const shareText = () => `📣 ${m.title}\n\n${m.body}${m.body ? '\n\n' : ''}À lire dans Rugbeo : ${location.origin}${location.pathname}#/messages/${m.id}`;
    const notRead = stats ? stats.filter(s => !s.read_at) : [];
    onHold(card, () => [
      ['Copier', () => { copyText(stats ? shareText() : `${m.title}\n\n${m.body}`, stats ? 'Message copié (avec le lien) : tu peux le coller dans WhatsApp.' : 'Message copié.'); track('message_copy'); }],
      stats && notRead.length ? [`Relancer ${notRead.length > 1 ? 'les ' + notRead.length + ' personnes qui n’ont' : 'la personne qui n’a'} pas lu`, () => remind(m, notRead.length)] : null,
      m.sender_id === uid ? ['Modifier', () => openCompose(m, () => render($('#hub-messages'), m.id))] : null,
      m.sender_id === uid || (stats && isBureau()) ? ['Supprimer', () => remove(m, uid), 'danger'] : null
    ], m.title);
    if (stats) {
      // Sous la bulle : qui a lu (et confirmé), comme « Lu » dans une messagerie
      const read = stats.filter(s => s.read_at), acked = stats.filter(s => s.ack_at);
      const name = s => esc(s.display_name) + (s.kid_name ? ` <small>(pour ${esc(s.kid_name)})</small>` : '');
      const box = el('details', 'msg-stats msg-who');
      box.appendChild(el('summary', 'bubble-status', `${read.length === stats.length && stats.length ? 'Lu par tous' : `Lu par ${read.length}/${stats.length}`}${m.require_ack ? ` · ✓ ${acked.length}/${stats.length} bien reçu` : ''}`));
      const det = (title, people) => el('p', 'small', `<strong>${title} (${people.length})</strong> ${people.length ? people.map(name).join(', ') : '—'}`);
      box.append(det('Pas encore lu', notRead), det('Ont lu', read));
      if (m.require_ack) box.appendChild(det('Pas encore confirmé', stats.filter(s => !s.ack_at)));
      view.appendChild(box);
      if (!localStorage.getItem('rugbeo-hold-tip')) { view.appendChild(el('p', 'chat-tip muted small', 'Astuce : reste appuyé sur ton message (clic droit sur ordinateur) pour le copier, le modifier, relancer ou le supprimer.')); try { localStorage.setItem('rugbeo-hold-tip', '1'); } catch (e) { /* stockage indisponible */ } }
    }
    if (mine && m.require_ack) {
      const ack = el('div', 'msg-ack');
      if (mine.ack_at) ack.appendChild(el('p', 'msg-acked', `✓ Bien reçu, confirmé ${when(mine.ack_at)}`));
      else ack.appendChild(btn('Bien reçu', 'primary', async b => {
        b.disabled = true;
        if (!demo()) { const { error: e } = await sb.rpc('ack_message', { p_message: id }); if (e) { b.disabled = false; return E.toast(A.errMsg(e)); } }
        track('message_ack'); E.toast('Merci, c’est confirmé.'); render(root, id);
      }));
      view.appendChild(ack);
    }
    if (mine) return thread(root, view, m, uid, uid, mine.for_kid ? 'vous' : 'tu');
    // Expéditeur, staff de l'équipe, bureau : réponses rangées par personne
    const { data: replies } = await sb.from('message_replies').select('thread_user').eq('message_id', m.id);
    const threads = [...new Set((replies || []).map(r => r.thread_user))];
    if (!threads.length && m.allow_replies) view.appendChild(el('p', 'chat-day', 'Pas encore de réponse. Les réponses n’arrivent qu’à toi' + (m.team_id ? ' et au staff de l’équipe.' : '.')));
    for (const t of threads) {
      const s = stats.find(x => x.user_id === t);
      view.appendChild(el('h4', 'msg-thread-h', s ? esc(s.display_name) : 'Membre'));
      await thread(root, view, m, uid, t, 'tu');
    }
  }
  async function remind(m, n) {
    const res = await push({ kind: 'message_reminder', message_id: m.id });
    track('message_remind', { n });
    const sent = res && res.data && res.data.sent;
    E.toast(sent ? `Relance envoyée sur ${plural(sent, 'téléphone', 'téléphones')}. Pour les autres, copie le message dans WhatsApp.` : 'Personne n’a pu être relancé par notification : copie le message dans WhatsApp.');
  }
  async function remove(m, uid) {
    if (!await window.RugbyDialog.confirm(`Supprimer « ${m.title} » ? Il disparaît chez tous les destinataires, avec les réponses.`, { title: 'Supprimer le message', ok: 'Supprimer', danger: true })) return;
    if (demo()) return E.toast('Mode démo : rien n’est supprimé.');
    if (m.attachment_path && m.sender_id === uid) await sb.storage.from('message-files').remove([m.attachment_path]).catch(() => {});
    const { error } = await sb.from('messages').delete().eq('id', m.id);
    if (error) return E.toast(A.errMsg(error));
    track('message_delete'); E.toast('Message supprimé.'); tab = 'envoyes'; E.go('messages');
  }
  /** Pièce jointe : image affichée, PDF à ouvrir (lien temporaire). */
  function attachment(m) {
    const box = el('div', 'msg-file');
    box.appendChild(el('p', 'muted small', 'Chargement de la pièce jointe…'));
    sb.storage.from('message-files').createSignedUrl(m.attachment_path, 3600).then(({ data, error }) => {
      box.replaceChildren();
      if (error || !data) { box.appendChild(el('p', 'muted small', 'Pièce jointe indisponible.')); return; }
      if (/^image\//.test(m.attachment_type)) { const a = el('a'); a.href = data.signedUrl; a.target = '_blank'; a.rel = 'noopener'; const img = el('img'); img.src = data.signedUrl; img.alt = m.attachment_name || 'Image jointe'; img.className = 'msg-img'; a.appendChild(img); box.appendChild(a); }
      else { const a = el('a', 'msg-doc', `📄 ${esc(m.attachment_name || 'Document PDF')}`); a.href = data.signedUrl; a.target = '_blank'; a.rel = 'noopener'; box.appendChild(a); }
    });
    return box;
  }
  /** Fil privé en bulles : un destinataire et l'expéditeur (et le staff de l'équipe pour un message de coach). */
  async function thread(root, view, m, uid, threadUser, voice) {
    const { data: replies } = await sb.from('message_replies').select('id, author_id, body, created_at, author:profiles!message_replies_author_id_fkey(display_name)').eq('message_id', m.id).eq('thread_user', threadUser).order('created_at');
    (replies || []).forEach(r => {
      const mineR = r.author_id === uid;
      const b = el('div', 'msg-reply bubble ' + (mineR ? 'mine' : 'theirs'), `${mineR ? '' : `<span class="msg-from">${esc((r.author && r.author.display_name) || 'Membre')}</span>`}<p>${linkify(r.body)}</p><span class="bubble-time">${timeOf(r.created_at)}</span>`);
      onHold(b, () => [['Copier', () => copyText(r.body, 'Réponse copiée.')]]);
      view.appendChild(b);
    });
    const isRecipient = threadUser === uid;
    if (isRecipient && !m.allow_replies) { view.appendChild(el('p', 'chat-day', 'Message d’information : pas de réponse possible.')); return; }
    const form = el('form', 'msg-reply-form chat-bar' + (isRecipient ? ' docked' : ''));
    const ta = el('textarea'); ta.rows = 1; ta.maxLength = 2000; ta.id = 'msg-reply-' + threadUser;
    ta.placeholder = isRecipient ? (voice === 'vous' ? 'Votre réponse (seul l’expéditeur la verra)' : 'Ta réponse (seul l’expéditeur la verra)') : 'Répondre (elle seule le verra)';
    ta.setAttribute('aria-label', ta.placeholder);
    ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
    const send = el('button', 'btn primary chat-send', '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" fill="currentColor"/></svg>'); send.type = 'submit'; send.setAttribute('aria-label', 'Envoyer');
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
    (isRecipient ? root : view).appendChild(form);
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
      // Pièce jointe : un bouton « + » (photo, appareil photo ou fichier, au choix du téléphone)
      const file = el('input'); file.type = 'file'; file.id = 'msg-file'; file.accept = 'image/jpeg,image/png,image/webp,application/pdf'; file.className = 'sr-only'; file.tabIndex = -1;
      const attach = el('div', 'msg-attach');
      const plus = el('button', 'msg-plus', '+'); plus.type = 'button'; plus.setAttribute('aria-label', 'Ajouter une photo ou un fichier');
      const fileInfo = el('span', 'msg-attach-info muted small', 'Photo ou PDF (5 Mo au plus)');
      plus.onclick = () => file.click();
      attach.append(plus, fileInfo, file); form.appendChild(attach);
      const showFile = f => {
        fileInfo.replaceChildren();
        if (!f) { fileInfo.textContent = 'Photo ou PDF (5 Mo au plus)'; attach.classList.remove('has-file'); return; }
        attach.classList.add('has-file');
        fileInfo.appendChild(el('span', 'msg-chip-name', `${/pdf/.test(f.type) ? '📄' : '🖼️'} ${esc(f.name)}`));
        const x = el('button', 'msg-chip-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Retirer la pièce jointe');
        x.onclick = () => { draft.file = null; file.value = ''; showFile(null); };
        fileInfo.appendChild(x);
      };
      file.onchange = async () => {
        draft.file = null; showFile(null);
        const f = file.files[0]; if (!f) return;
        if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.type)) { fileInfo.textContent = 'Seulement une image (JPEG, PNG, WebP) ou un PDF.'; file.value = ''; return; }
        const ready = /^image\//.test(f.type) && f.size > 1.5e6 ? await shrink(f) : f;
        if (ready.size > 5 * 1024 * 1024) { fileInfo.textContent = 'Fichier trop lourd : 5 Mo au plus.'; file.value = ''; return; }
        draft.file = { blob: ready, name: f.name.replace(/[^\w.\- ]+/g, '_').slice(-80), type: ready.type || f.type };
        showFile(draft.file);
      };
    }
    const opts = el('fieldset', 'msg-opts'); opts.appendChild(el('legend', '', 'Options'));
    opts.insertAdjacentHTML('beforeend', `
      <label class="check"><input type="checkbox" id="msg-pin"> Épingler sur l’accueil</label>
      <label class="msg-exp">Disparaît de l’accueil le<input type="date" id="msg-expires"></label>
      <label class="check"><input type="checkbox" id="msg-ack"> Demander une confirmation (« Bien reçu »)</label>
      <label class="check"><input type="checkbox" id="msg-replies" checked> Autoriser les réponses (privées, vers toi)</label>`);
    if (bureau) form.appendChild(opts);   // options : bureau seulement (un coach envoie un message simple)
    const err = el('p', 'form-error'); err.setAttribute('role', 'alert'); form.appendChild(err);
    const submit = el('button', 'btn primary wide', edit ? 'Enregistrer' : 'Envoyer'); submit.type = 'submit'; form.appendChild(submit);
    body.appendChild(form);
    if (edit) {
      title.value = edit.title; text.value = edit.body;
      opts.querySelector('#msg-pin').checked = edit.pinned; opts.querySelector('#msg-ack').checked = edit.require_ack; opts.querySelector('#msg-replies').checked = edit.allow_replies;
      if (edit.expires_at) opts.querySelector('#msg-expires').value = edit.expires_at.slice(0, 10);
    }
    form.onsubmit = async e => {
      e.preventDefault(); err.textContent = '';
      if (!title.value.trim()) { err.textContent = 'Donne un titre au message.'; return; }
      const exp = opts.querySelector('#msg-expires').value;
      const common = { pinned: opts.querySelector('#msg-pin').checked, expires: exp ? new Date(exp + 'T23:59:00').toISOString() : null, ack: opts.querySelector('#msg-ack').checked, replies: opts.querySelector('#msg-replies').checked };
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

  window.RugbyMessages = { render, inbox, openCompose, canWrite, picker };
})();
