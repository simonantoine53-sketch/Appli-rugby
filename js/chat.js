/* Discussions entre joueurs (migration 0039) : conversations directes ou de groupe entre adultes du club.
   - Dans la page Messages, onglet « Discussions » (#/messages/discussions) ; une conversation : #/messages/d-<id>.
   - Temps réel (nouveaux messages, lectures, « … » quand quelqu'un écrit), non lus, envoi hors connexion rejoué au retour du réseau.
   - Appui long (clic droit sur ordinateur) sur un message : copier, modifier, supprimer (les miens) ; copier, signaler (les autres).
   - Seuls les participants lisent. Un message signalé est masqué tout de suite ; le bureau (Équipe › Club) ou le back-office décide.
   - Activées par le bureau, club par club (désactivées par défaut) ; case « J'ai 18 ans ou plus » à la première utilisation. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const E = window.RugbyEditor;
  const A = window.RugbyAccount;
  const off = { renderList: () => {}, renderConv: () => {}, status: async () => ({ enabled: false }), unread: async () => 0, clubSection: async () => {}, adminSection: async () => {} };
  if (!A || !A.isActive()) { window.RugbyChat = off; return; }
  const sb = A.sb;
  const track = (name, props) => { if (window.RugbyTrack) window.RugbyTrack.track(name, props); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = s => esc(s).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)»]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls); b.type = 'button'; b.textContent = label; b.onclick = e => { e.stopPropagation(); fn(b); }; return b; };
  const demo = () => window.RugbyDemo && window.RugbyDemo.isOn();
  const push = body => { if (sb.functions && !demo()) return sb.functions.invoke('push-notify', { body }).catch(() => null); return Promise.resolve(null); };
  const hm = d => { d = new Date(d); return `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}`; };
  const dayOf = d => { d = new Date(d); const t = new Date(); const y = new Date(Date.now() - 864e5); return d.toDateString() === t.toDateString() ? 'Aujourd’hui' : d.toDateString() === y.toDateString() ? 'Hier' : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); };
  const shortWhen = d => { d = new Date(d); return d.toDateString() === new Date().toDateString() ? hm(d) : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); };
  const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const isNetwork = e => !navigator.onLine || (window.RugbyOffline && window.RugbyOffline.isNetwork && window.RugbyOffline.isNetwork(e)) || /fetch|network|Failed to/i.test((e && e.message) || '');
  let authId = null;
  const me = async () => authId || (authId = ((await sb.auth.getUser()).data.user || {}).id);
  sb.auth.onAuthStateChange && sb.auth.onAuthStateChange(() => { authId = null; statusCache = {}; });

  /** Appui long (téléphone) ou clic droit (ordinateur) : menu d'actions. */
  function onHold(node, items, title) {
    const open = () => { const list = items().filter(Boolean); if (list.length) { node.classList.add('hold'); window.RugbySelect.openMenu(node, list, title); setTimeout(() => node.classList.remove('hold'), 250); } };
    node.addEventListener('contextmenu', e => { e.preventDefault(); open(); });
    let timer = null, start = null;
    node.addEventListener('touchstart', e => { start = e.touches[0]; timer = setTimeout(() => { timer = null; if (navigator.vibrate) navigator.vibrate(10); open(); }, 480); }, { passive: true });
    const stop = () => { if (timer) clearTimeout(timer); timer = null; };
    node.addEventListener('touchmove', e => { if (start && Math.hypot(e.touches[0].clientX - start.clientX, e.touches[0].clientY - start.clientY) > 10) stop(); }, { passive: true });
    node.addEventListener('touchend', stop); node.addEventListener('touchcancel', stop);
    node.classList.add('holdable');
  }
  const copyText = text => { const ok = () => E.toast('Message copié.'); if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, () => window.RugbyDialog.copy(text)); else window.RugbyDialog.copy(text); };

  /* ---------- État pour le club ---------- */
  let statusCache = {};
  async function status(club) {
    if (!club || demo()) return { enabled: false };
    const hit = statusCache[club];
    if (hit && Date.now() - hit.at < 60e3) return hit.st;   // une minute : une activation par le bureau apparaît vite
    const { data, error } = await sb.rpc('chat_status', { p_club: club });
    if (error || !data) return { enabled: false };
    statusCache[club] = { st: data, at: Date.now() };
    return data;
  }
  const canUse = st => st && st.enabled && !st.minor && st.in_club;
  async function unread() {
    if (demo()) return 0;
    const { data, error } = await sb.rpc('chat_unread');
    return error ? 0 : (data || 0);
  }

  /* ---------- Hors connexion : messages en attente, rejoués au retour du réseau ---------- */
  const QKEY = 'rugbeo-chat-queue';
  const readQ = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch (e) { return []; } };
  const writeQ = q => { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch (e) { /* stockage indisponible */ } };
  let flushing = false;
  async function flush() {
    if (flushing || !navigator.onLine) return;
    const q = readQ(); if (!q.length) return;
    flushing = true;
    const left = [];
    for (const m of q) {
      const { error } = await sb.rpc('chat_send', { p_conv: m.cid, p_id: m.id, p_body: m.body });
      if (error && isNetwork(error)) { left.push(m); continue; }
      if (!error) push({ kind: 'chat_message', message_id: m.id });
      if (cur && cur.cid === m.cid) cur.onQueue(m.id, error);
    }
    writeQ(left);
    flushing = false;
  }
  window.addEventListener('online', flush);
  setTimeout(flush, 3000);

  /* ---------- Liste des discussions ---------- */
  let listSeq = 0, listLive = null;
  async function renderList(box, club, isBureau) {
    const my = ++listSeq;
    leaveConv();
    box.replaceChildren(el('p', 'muted', 'Chargement…'));
    const st = await status(club);
    if (my !== listSeq) return;
    box.replaceChildren();
    if (!st.enabled) {
      box.appendChild(el('div', 'soon-card', isBureau
        ? '<h2>Discussions désactivées</h2><p>Les discussions entre joueurs adultes ne sont pas activées dans ton club. Tu peux les activer dans Équipe › Club.</p>'
        : '<h2>Discussions désactivées</h2><p>Le bureau du club n’a pas activé les discussions entre joueurs.</p>'));
      return;
    }
    if (st.minor) { box.appendChild(el('div', 'soon-card', '<h2>Réservé aux adultes</h2><p>Les discussions entre joueurs sont réservées aux membres de 18 ans ou plus.</p>')); return; }
    if (!st.confirmed) {
      const gate = el('div', 'soon-card chat-gate', '<h2>Discussions entre joueurs</h2><p>Écris à un coéquipier ou crée un groupe avec des membres adultes du club. Seuls les participants lisent la conversation (ni le staff, ni le bureau). Un message qui pose problème peut être signalé au bureau.</p>');
      const lab = el('label', 'check'); lab.innerHTML = '<input type="checkbox" id="chat-adult"> Je confirme avoir 18 ans ou plus';
      const go = btn('Continuer', 'primary', async b => {
        if (!lab.querySelector('input').checked) return E.toast('Coche la case pour continuer.');
        b.disabled = true;
        const { error } = await sb.rpc('chat_confirm_adult');
        b.disabled = false;
        if (error) return E.toast(A.errMsg(error));
        track('chat_adult_ok'); delete statusCache[club]; renderList(box, club, isBureau);
      });
      gate.append(lab, go);
      box.appendChild(gate);
      return;
    }
    const uid = await me();
    const bar = el('div', 'page-actions chat-list-actions');
    bar.appendChild(btn('+ Nouvelle discussion', 'primary small', () => openNew(club)));
    box.appendChild(bar);
    const list = el('div', 'chat-list'); box.appendChild(list);
    const draw = async () => {
      const { data, error } = await sb.rpc('chat_list', { p_club: club });
      if (my !== listSeq) return;
      list.replaceChildren();
      if (error) { list.appendChild(window.RugbyOffline && window.RugbyOffline.isNetwork(error) ? window.RugbyOffline.card(draw) : el('p', 'library-empty', 'Erreur : ' + esc(A.errMsg(error)))); return; }
      if (!(data || []).length) { list.appendChild(el('div', 'soon-card msg-empty', '<h2>Aucune discussion</h2><p>Lance une conversation avec un coéquipier, ou crée un groupe (covoiturage, 3e mi-temps…).</p>')); return; }
      data.forEach(c => list.appendChild(row(c, uid)));
    };
    await draw();
    // Temps réel : un nouveau message dans une de mes conversations rafraîchit la liste
    if (listLive) { sb.removeChannel(listLive); listLive = null; }
    listLive = sb.channel('chat-list-' + uid).on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_messages' }, () => { if (my === listSeq && document.contains(list)) draw(); }).subscribe();
  }
  const convName = c => c.title || (c.members || []).map(m => m.name).join(', ') || 'Conversation';
  function row(c, uid) {
    const r = el('button', 'chat-row' + (c.unread ? ' unread' : ''));
    r.type = 'button';
    const last = c.last_state === 'deleted' ? 'Message supprimé' : c.last_state === 'hidden' ? 'Message masqué après signalement'
      : c.last_body ? (c.last_author === uid ? 'Toi : ' : c.is_group ? `${(c.members.find(m => m.id === c.last_author) || {}).name || 'Membre'} : ` : '') + c.last_body : 'Pas encore de message';
    r.innerHTML = `<span class="chat-avatar" aria-hidden="true">${c.is_group ? '👥' : esc(initials(convName(c)))}</span>
      <span class="chat-row-main"><span class="chat-row-top"><strong>${esc(convName(c))}</strong><span>${c.muted ? '🔕 ' : ''}${shortWhen(c.last_message_at)}</span></span>
      <span class="chat-row-last">${esc(last.slice(0, 120))}</span></span>${c.unread ? `<span class="chat-badge" aria-label="${c.unread} non lu${c.unread > 1 ? 's' : ''}">${c.unread}</span>` : ''}`;
    r.onclick = () => E.go('messages', 'd-' + c.id);
    return r;
  }

  /** Nouvelle discussion : une personne (directe) ou plusieurs (groupe, avec un nom facultatif). */
  async function openNew(club) {
    $('#msg-compose-title').textContent = 'Nouvelle discussion';
    const body = $('#msg-compose-body'); body.replaceChildren(el('p', 'muted', 'Chargement des membres…'));
    E.openModal('modal-message');
    const { data, error } = await sb.rpc('chat_people', { p_club: club });
    if (error) { body.replaceChildren(el('p', 'form-error', esc(A.errMsg(error)))); return; }
    const form = el('form', 'form msg-form'); form.id = 'chat-new-form';
    form.appendChild(el('span', 'profile-label', 'Avec qui ?'));
    const pick = window.RugbyMessages.picker((data || []).map(p => ({ id: p.user_id, name: p.display_name, sub: p.teams || '' })));
    form.appendChild(pick);
    const nameLab = el('label', 'hidden', 'Nom du groupe (facultatif)');
    const name = el('input'); name.id = 'chat-group-name'; name.maxLength = 60; name.placeholder = 'Ex. Covoiturage samedi';
    nameLab.appendChild(name); form.appendChild(nameLab);
    pick.addEventListener('change', () => nameLab.classList.toggle('hidden', pick.querySelectorAll('input:checked').length < 2));
    form.appendChild(el('p', 'help', 'Seuls les membres adultes du club apparaissent. Seuls les participants liront la discussion.'));
    const err = el('p', 'form-error'); err.setAttribute('role', 'alert'); form.appendChild(err);
    const go = el('button', 'btn primary wide', 'Commencer'); go.type = 'submit'; form.appendChild(go);
    form.onsubmit = async e => {
      e.preventDefault(); err.textContent = '';
      const ids = [...form.querySelectorAll('input[name="msg-member"]:checked')].map(c => c.value);
      if (!ids.length) { err.textContent = 'Choisis au moins une personne.'; return; }
      go.disabled = true;
      const { data: cid, error: e2 } = await sb.rpc('chat_start', { p_club: club, p_members: ids, p_title: name.value.trim() || null });
      go.disabled = false;
      if (e2) { err.textContent = A.errMsg(e2); return; }
      track('chat_start', { n: ids.length });
      E.closeModal('modal-message');
      E.go('messages', 'd-' + cid);
    };
    body.replaceChildren(form);
  }

  /* ---------- Une conversation ---------- */
  let cur = null;   // conversation ouverte : { cid, cleanup, onQueue }
  function leaveConv() { if (cur) { const c = cur; cur = null; c.cleanup(); } }
  window.addEventListener('hashchange', () => { if (cur && !location.hash.includes('d-' + cur.cid)) leaveConv(); });

  async function renderConv(root, cid) {
    leaveConv(); ++listSeq;
    const uid = await me();
    root.replaceChildren(el('p', 'muted', 'Chargement…'));
    const [{ data: c, error }, { data: mem }, { data: msgs }, { data: blocks }] = await Promise.all([
      sb.from('conversations').select('id, club_id, is_group, title').eq('id', cid).maybeSingle(),
      sb.from('conversation_members').select('user_id, last_read_at, muted, left_at, profiles!conversation_members_user_id_fkey(display_name)').eq('conversation_id', cid),
      sb.from('conversation_messages').select('id, author_id, body, created_at, edited_at, deleted_at, hidden_at').eq('conversation_id', cid).order('created_at', { ascending: false }).limit(300),
      sb.from('user_blocks').select('blocked_id')
    ]);
    if (error || !c) { root.replaceChildren(el('p', 'library-empty', 'Cette discussion n’existe plus ou tu l’as quittée.'), btn('‹ Discussions', 'outline', () => E.go('messages', 'discussions'))); return; }
    const S = {
      members: (mem || []).map(m => ({ id: m.user_id, name: (m.profiles && m.profiles.display_name) || 'Membre', read: m.last_read_at, muted: m.muted, left: !!m.left_at })),
      msgs: (msgs || []).reverse(),
      blocked: new Set((blocks || []).map(b => b.blocked_id)),
      pending: readQ().filter(q => q.cid === cid).map(q => ({ id: q.id, author_id: uid, body: q.body, created_at: q.at, pending: true })),
      typing: {}
    };
    const meRow = () => S.members.find(m => m.id === uid) || {};
    const others = () => S.members.filter(m => m.id !== uid);
    const nameOf = id => (S.members.find(m => m.id === id) || {}).name || 'Membre';
    const title = c.title || others().map(m => m.name).join(', ') || 'Conversation';
    root.replaceChildren();
    const head = el('div', 'chat-head');
    const back = btn('‹', 'link chat-back', () => E.go('messages', 'discussions')); back.setAttribute('aria-label', 'Retour aux discussions');
    const info = el('div', 'chat-head-main');
    const sub = () => c.is_group ? `${others().filter(m => !m.left).length + 1} participants · ${others().filter(m => !m.left).map(m => m.name.split(' ')[0]).join(', ')}` : 'Discussion privée';
    info.innerHTML = `<strong>${esc(title)}</strong><span class="muted small">${meRow().muted ? '🔕 ' : ''}${esc(sub())}</span>`;
    const more = btn('⋯', 'ghost small', () => window.RugbySelect.openMenu(more, menu(), title)); more.setAttribute('aria-label', 'Options de la discussion');
    head.append(back, info, more);
    root.appendChild(head);
    const view = el('div', 'chat-view'); root.appendChild(view);
    const typing = el('div', 'chat-typing hidden', '<i></i><i></i><i></i>'); typing.setAttribute('aria-label', 'En train d’écrire');
    const typingWho = el('p', 'chat-who hidden');

    function menu() {
      const items = [[meRow().muted ? 'Réactiver les notifications' : 'Couper les notifications', async () => {
        const v = !meRow().muted;
        const { error: e } = await sb.from('conversation_members').update({ muted: v }).eq('conversation_id', cid).eq('user_id', uid);
        if (e) return E.toast(A.errMsg(e));
        meRow().muted = v; info.innerHTML = `<strong>${esc(title)}</strong><span class="muted small">${v ? '🔕 ' : ''}${esc(sub())}</span>`;
        E.toast(v ? 'Notifications coupées pour cette discussion.' : 'Notifications réactivées.'); track('chat_mute', { on: v });
      }]];
      const blockable = others().filter(m => !S.blocked.has(m.id));
      if (!c.is_group && blockable.length) items.push([`Bloquer ${blockable[0].name}`, () => block(blockable[0]), 'danger']);
      else if (c.is_group && blockable.length) items.push(['Bloquer quelqu’un…', () => setTimeout(() => window.RugbySelect.openMenu(more, blockable.map(m => [m.name, () => block(m)]), 'Bloquer'), 0), 'danger']);
      items.push(['Quitter la discussion', async () => {
        if (!await window.RugbyDialog.confirm(c.is_group ? 'Quitter ce groupe ? Tu ne recevras plus ses messages.' : 'Retirer cette discussion de ta liste ? Elle reviendra si la personne t’écrit.', { title: 'Quitter la discussion', ok: 'Quitter', danger: true })) return;
        const { error: e } = await sb.rpc('chat_leave', { p_conv: cid });
        if (e) return E.toast(A.errMsg(e));
        track('chat_leave'); E.toast('Discussion quittée.'); E.go('messages', 'discussions');
      }, 'danger']);
      return items;
    }
    async function block(m) {
      if (!await window.RugbyDialog.confirm(`Bloquer ${m.name} ? Vous ne pourrez plus vous écrire en privé et ses messages seront cachés dans les groupes. Tu pourras le débloquer dans ce menu.`, { title: 'Bloquer', ok: 'Bloquer', danger: true })) return;
      const { error: e } = await sb.rpc('chat_block', { p_user: m.id });
      if (e) return E.toast(A.errMsg(e));
      S.blocked.add(m.id); track('chat_block'); E.toast(`${m.name} est bloqué.`); draw();
    }

    // Bulles
    function draw() {
      const atBottom = isAtBottom();
      view.replaceChildren();
      const all = S.msgs.concat(S.pending.filter(p => !S.msgs.some(m => m.id === p.id)));
      if (!all.length) view.appendChild(el('p', 'chat-day', c.is_group ? 'Groupe créé. Écris le premier message !' : 'Écris ton premier message. Seuls vous deux le lirez.'));
      let lastDay = '', lastAuthor = null;
      const myLast = [...all].reverse().find(m => m.author_id === uid && !m.deleted_at && !m.hidden_at);
      all.forEach(m => {
        const day = dayOf(m.created_at);
        if (day !== lastDay) { view.appendChild(el('p', 'chat-day', day)); lastDay = day; lastAuthor = null; }
        const mine = m.author_id === uid;
        const blocked = !mine && S.blocked.has(m.author_id);
        if (c.is_group && !mine && m.author_id !== lastAuthor) view.appendChild(el('p', 'chat-who', esc(nameOf(m.author_id))));
        lastAuthor = m.author_id;
        const gone = m.deleted_at ? 'Message supprimé' : m.hidden_at ? 'Message masqué après signalement' : blocked ? 'Message d’une personne bloquée' : '';
        const b = el('div', `bubble ${mine ? 'mine' : 'theirs'}${gone ? ' gone' : ''}${m.pending ? ' pending' : ''}${m.failed ? ' failed' : ''}`);
        b.dataset.id = m.id;
        b.innerHTML = gone ? `<p>${gone}</p>` : `<p>${linkify(m.body)}</p><span class="bubble-time">${m.pending ? (m.failed ? 'Pas envoyé' : 'En attente…') : hm(m.created_at)}${m.edited_at ? ' · modifié' : ''}</span>`;
        if (!gone) onHold(b, () => mine ? [
          ['Copier', () => copyText(m.body)],
          m.pending ? null : ['Modifier', () => edit(m)],
          m.failed ? ['Réessayer', () => send(m.body, m.id)] : null,
          ['Supprimer', () => remove(m), 'danger']
        ] : [
          ['Copier', () => copyText(m.body)],
          ['Signaler au bureau', () => report(m), 'danger']
        ]);
        view.appendChild(b);
        if (m === myLast && !m.pending) view.appendChild(el('span', 'bubble-status chat-read', readLabel(m)));
      });
      view.append(typingWho, typing);
      if (atBottom) scrollDown();
    }
    function readLabel(m) {
      const t = new Date(m.created_at).getTime();
      const os = others().filter(o => !o.left);
      const read = os.filter(o => o.read && new Date(o.read).getTime() >= t);
      if (!c.is_group) return read.length ? 'Lu' : 'Distribué';
      return read.length === os.length && os.length ? 'Lu par tous' : read.length ? `Lu par ${read.length}` : 'Distribué';
    }
    const scroller = () => document.scrollingElement;
    const isAtBottom = () => { const s = root.closest('.hub-scroll, .view, main') || scroller(); return !s || s.scrollHeight - s.scrollTop - s.clientHeight < 120; };
    const scrollDown = () => requestAnimationFrame(() => { form.scrollIntoView({ block: 'end' }); });

    async function edit(m) {
      const v = await window.RugbyDialog.prompt('Modifier le message', m.body, { title: 'Modifier', ok: 'Enregistrer', maxLength: 4000 });
      if (v == null || !v.trim() || v.trim() === m.body) return;
      const { error: e } = await sb.rpc('chat_edit', { p_msg: m.id, p_body: v.trim() });
      if (e) return E.toast(A.errMsg(e));
      m.body = v.trim(); m.edited_at = new Date().toISOString(); track('chat_edit'); draw();
    }
    async function remove(m) {
      if (m.pending) { writeQ(readQ().filter(q => q.id !== m.id)); S.pending = S.pending.filter(p => p.id !== m.id); return draw(); }
      if (!await window.RugbyDialog.confirm('Supprimer ce message pour tout le monde ?', { title: 'Supprimer', ok: 'Supprimer', danger: true })) return;
      const { error: e } = await sb.rpc('chat_delete', { p_msg: m.id });
      if (e) return E.toast(A.errMsg(e));
      m.deleted_at = new Date().toISOString(); m.body = ''; track('chat_delete'); draw();
    }
    async function report(m) {
      const why = await window.RugbyDialog.prompt('Pourquoi signales-tu ce message ? (facultatif)', '', { title: 'Signaler au bureau', ok: 'Signaler', maxLength: 300, required: false, message: 'Le message est masqué tout de suite pour tout le monde. Le bureau du club le lit, avec les messages juste avant, puis le supprime ou le rétablit.' });
      if (why == null) return;
      const { data: rid, error: e } = await sb.rpc('chat_report', { p_msg: m.id, p_reason: why.trim() || null });
      if (e) return E.toast(A.errMsg(e));
      m.hidden_at = new Date().toISOString(); m.body = '';
      push({ kind: 'chat_report', report_id: rid });
      track('chat_report'); E.toast('Merci. Le message est masqué et le bureau est prévenu.'); draw();
    }

    // Barre d'écriture
    const form = el('form', 'chat-bar docked');
    const ta = el('textarea'); ta.rows = 1; ta.maxLength = 4000; ta.id = 'chat-input'; ta.placeholder = 'Message'; ta.setAttribute('aria-label', 'Écrire un message');
    const sendBtn = el('button', 'btn primary chat-send', '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" fill="currentColor"/></svg>');
    sendBtn.type = 'submit'; sendBtn.setAttribute('aria-label', 'Envoyer');
    form.append(ta, sendBtn);
    root.appendChild(form);
    const blockedDirect = () => !c.is_group && others().some(o => S.blocked.has(o.id));
    ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; sayTyping(); };
    ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); form.requestSubmit(); } };
    form.onsubmit = e => {
      e.preventDefault();
      const body = ta.value.trim(); if (!body) return;
      if (blockedDirect()) return E.toast('Tu as bloqué cette personne.');
      ta.value = ''; ta.style.height = 'auto'; ta.focus();
      send(body);
    };
    async function send(body, id) {
      id = id || crypto.randomUUID();
      const at = new Date().toISOString();
      let p = S.pending.find(x => x.id === id);
      if (!p) { p = { id, author_id: uid, body, created_at: at, pending: true }; S.pending.push(p); }
      p.failed = false;
      draw(); scrollDown();
      if (demo()) return;
      if (!navigator.onLine) { queue(p); return; }
      const { data, error: e } = await sb.rpc('chat_send', { p_conv: cid, p_id: id, p_body: body });
      if (e) {
        if (isNetwork(e)) { queue(p); return; }
        p.failed = true; draw(); return E.toast(A.errMsg(e));
      }
      S.pending = S.pending.filter(x => x.id !== id);
      if (!S.msgs.some(x => x.id === id)) S.msgs.push({ id, author_id: uid, body, created_at: data.created_at });
      draw();
      push({ kind: 'chat_message', message_id: id });
      track('chat_send', { group: c.is_group });
    }
    function queue(p) {
      const q = readQ(); if (!q.some(x => x.id === p.id)) { q.push({ id: p.id, cid, body: p.body, at: p.created_at }); writeQ(q); }
      E.toast('Pas de réseau : le message partira dès que la connexion revient.');
      draw();
    }

    // Temps réel : messages, lectures, « … »
    const live = sb.channel('chat-' + cid)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_messages', filter: 'conversation_id=eq.' + cid }, ev => {
        const m = ev.new; if (!m || !m.id) return;
        const i = S.msgs.findIndex(x => x.id === m.id);
        if (i >= 0) Object.assign(S.msgs[i], m); else S.msgs.push(m);
        S.pending = S.pending.filter(x => x.id !== m.id);
        if (m.author_id !== uid) { delete S.typing[m.author_id]; showTyping(); markRead(); }
        draw();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members', filter: 'conversation_id=eq.' + cid }, ev => {
        const r = ev.new, o = r && S.members.find(x => x.id === r.user_id);
        if (o && o.id !== uid) { o.read = r.last_read_at; o.left = !!r.left_at; const s = view.querySelector('.chat-read'); if (s) { const last = [...S.msgs].reverse().find(m => m.author_id === uid && !m.deleted_at && !m.hidden_at); if (last) s.textContent = readLabel(last); } }
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!payload || payload.uid === uid) return;
        S.typing[payload.uid] = Date.now(); showTyping();
        setTimeout(showTyping, 4200);
      })
      .subscribe();
    let lastTyping = 0;
    function sayTyping() {
      if (Date.now() - lastTyping < 2500 || !ta.value.trim()) return;
      lastTyping = Date.now();
      live.send({ type: 'broadcast', event: 'typing', payload: { uid } }).catch(() => {});
    }
    function showTyping() {
      const now = Date.now();
      const who = Object.keys(S.typing).filter(k => now - S.typing[k] < 4000 && !S.blocked.has(k));
      Object.keys(S.typing).forEach(k => { if (!who.includes(k)) delete S.typing[k]; });
      const was = !typing.classList.contains('hidden');
      typing.classList.toggle('hidden', !who.length);
      typingWho.classList.toggle('hidden', !who.length || !c.is_group);
      typingWho.textContent = who.map(nameOf).map(n => n.split(' ')[0]).join(', ');
      if (!was && who.length && isAtBottom()) scrollDown();
    }

    // Conversation ouverte : lue au fur et à mesure, pas de notification pendant ce temps
    async function markRead() {
      if (document.visibilityState !== 'visible' || demo()) return;
      await sb.from('conversation_members').update({ last_read_at: new Date().toISOString(), active_until: new Date(Date.now() + 75e3).toISOString() }).eq('conversation_id', cid).eq('user_id', uid);
      if (window.RugbyHub && window.RugbyHub.refreshBadges) window.RugbyHub.refreshBadges();
    }
    const beat = setInterval(markRead, 30e3);
    const onVis = () => { if (document.visibilityState === 'visible') markRead(); else sb.from('conversation_members').update({ active_until: null }).eq('conversation_id', cid).eq('user_id', uid).then(() => {}); };
    document.addEventListener('visibilitychange', onVis);
    cur = {
      cid,
      cleanup: () => {
        clearInterval(beat); document.removeEventListener('visibilitychange', onVis); sb.removeChannel(live);
        sb.from('conversation_members').update({ active_until: null }).eq('conversation_id', cid).eq('user_id', uid).then(() => {});
      },
      onQueue: (id, e) => { const p = S.pending.find(x => x.id === id); if (!p) return; if (e) p.failed = true; else { S.pending = S.pending.filter(x => x.id !== id); if (!S.msgs.some(x => x.id === id)) S.msgs.push({ id, author_id: uid, body: p.body, created_at: new Date().toISOString() }); } draw(); }
    };
    draw();
    markRead();
    flush();
    track('chat_open', { group: c.is_group });
    if (window.matchMedia('(pointer: fine)').matches) ta.focus();
  }

  /* ---------- Bureau (Équipe › Club) : activer, signalements ---------- */
  async function clubSection(root, club, admin) {
    if (!admin) return;
    const sec = el('div', 'club-section chat-admin');
    sec.appendChild(el('h3', 'club-h3', 'Discussions entre joueurs'));
    const on = !!(club.settings && club.settings.chat);
    const lab = el('label', 'check'); lab.innerHTML = `<input type="checkbox" id="chat-enabled"${on ? ' checked' : ''}> Autoriser les discussions entre membres adultes du club`;
    lab.querySelector('input').onchange = async e => {
      const v = e.target.checked;
      if (v && !await window.RugbyDialog.confirm('Les membres adultes pourront s’écrire en privé ou en groupe. Le bureau ne lit pas les discussions : il reçoit seulement les messages signalés, pour les supprimer ou les rétablir.', { title: 'Activer les discussions', ok: 'Activer' })) { e.target.checked = false; return; }
      const { error } = await sb.rpc('chat_set_enabled', { p_club: club.id, p_on: v });
      if (error) { e.target.checked = !v; return E.toast(A.errMsg(error)); }
      club.settings = Object.assign({}, club.settings || {}, { chat: v }); delete statusCache[club.id];
      track('chat_enable', { on: v }); E.toast(v ? 'Discussions activées : elles apparaissent dans Messages.' : 'Discussions désactivées.');
    };
    sec.appendChild(lab);
    sec.appendChild(el('p', 'help', 'Réservées aux adultes. Seuls les participants lisent une discussion. Un message signalé est masqué tout de suite et arrive ici.'));
    const box = el('div', 'chat-reports'); sec.appendChild(box);
    root.appendChild(sec);
    await reports(box, club.id);
  }
  async function reports(box, clubId) {
    const { data, error } = await sb.rpc('chat_reports', { p_club: clubId });
    box.replaceChildren();
    if (error) { box.appendChild(el('p', 'form-error', esc(A.errMsg(error)))); return; }
    const open = (data || []).filter(r => !r.resolved_at), done = (data || []).filter(r => r.resolved_at);
    box.appendChild(el('p', 'profile-label', `Signalements ${open.length ? `à traiter (${open.length})` : ': aucun à traiter'}`));
    open.concat(done.slice(0, 10)).forEach(r => {
      const card = el('div', 'chat-report' + (r.resolved_at ? ' done' : ''));
      card.appendChild(el('p', 'small', `${clubId ? '' : `<strong>${esc(r.club_name)}</strong> · `}Signalé par <strong>${esc(r.reporter)}</strong> le ${new Date(r.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${hm(r.created_at)}${r.reason ? ` · « ${esc(r.reason)} »` : ''}`));
      if ((r.context || []).length) {
        const d = el('details', 'msg-who'); d.appendChild(el('summary', '', `Contexte (${r.context.length} message${r.context.length > 1 ? 's' : ''} avant)`));
        const ol = el('ol'); r.context.forEach(x => ol.appendChild(el('li', '', `<strong>${esc(x.author)}</strong> : ${esc(x.body)}`))); d.appendChild(ol); card.appendChild(d);
      }
      card.appendChild(el('p', 'small', `Message de <strong>${esc(r.author)}</strong> :`));
      card.appendChild(el('blockquote', '', r.resolution === 'deleted' ? '<em>Supprimé</em>' : esc(r.original_body)));
      if (r.resolved_at) card.appendChild(el('p', 'muted small', r.resolution === 'deleted' ? 'Message supprimé.' : 'Message rétabli.'));
      else {
        const acts = el('div', 'row-wrap');
        acts.appendChild(btn('Supprimer le message', 'outline small danger', () => moderate(r, 'deleted', box, clubId)));
        acts.appendChild(btn('Rétablir', 'outline small', () => moderate(r, 'restored', box, clubId)));
        card.appendChild(acts);
      }
      box.appendChild(card);
    });
  }
  async function moderate(r, action, box, clubId) {
    if (action === 'deleted' && !await window.RugbyDialog.confirm('Supprimer définitivement ce message ?', { title: 'Supprimer', ok: 'Supprimer', danger: true })) return;
    const { error } = await sb.rpc('chat_moderate', { p_report: r.id, p_action: action });
    if (error) return E.toast(A.errMsg(error));
    track('chat_moderate', { action }); E.toast(action === 'deleted' ? 'Message supprimé.' : 'Message rétabli dans la discussion.');
    reports(box, clubId);
  }
  /** Back-office : signalements de tous les clubs. */
  async function adminSection(root) {
    const sec = el('section', 'admin-section chat-admin');
    sec.appendChild(el('h2', '', 'Signalements des discussions'));
    const box = el('div', 'chat-reports'); sec.appendChild(box);
    root.appendChild(sec);
    await reports(box, null);
  }

  window.RugbyChat = { status, canUse, unread, renderList, renderConv, clubSection, adminSection, onHold, leave: leaveConv };
})();
