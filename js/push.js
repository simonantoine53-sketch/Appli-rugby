/* Notifications push (Web Push) : inscription du navigateur et envoi via la fonction Edge « push-notify ». */
(function () {
  const $ = s => document.querySelector(s);
  const cfg = window.RUGBY_CONFIG || {};
  const acc = () => window.RugbyAccount;
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!cfg.vapidPublicKey;
  const isIosNotInstalled = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !window.navigator.standalone;
  let reg = null;

  async function getReg() {
    if (reg) return reg;
    if (!('serviceWorker' in navigator)) return null;
    try { reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; return reg; }
    catch (e) { console.warn('service worker', e); return null; }
  }
  if ('serviceWorker' in navigator) window.addEventListener('load', () => { getReg(); });

  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - b64.length % 4) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  }
  function b64url(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

  async function current() { const r = await getReg(); return r ? r.pushManager.getSubscription() : null; }

  async function enable() {
    const A = acc(); if (!A || !A.isLoggedIn()) return;
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { $('#push-help').textContent = 'Notifications refusées par le navigateur. Autorise-les dans les réglages du site.'; return; }
    const r = await getReg(); if (!r) return;
    let sub = await r.pushManager.getSubscription();
    if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.vapidPublicKey) });
    const j = sub.toJSON();
    const { error } = await A.sb.from('push_subscriptions').upsert({ user_id: A.authUser().id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 200) }, { onConflict: 'endpoint' });
    if (error) { console.warn(error); $('#push-help').textContent = 'Impossible d’enregistrer l’abonnement : ' + error.message; return; }
    renderButton(true);
  }
  async function disable() {
    const A = acc(); const sub = await current();
    if (sub) { if (A && A.isLoggedIn()) await A.sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
    renderButton(true);
  }

  async function renderButton(hasTeam) {
    const block = $('#push-block'), btn = $('#btn-push'), help = $('#push-help');
    if (!block) return;
    if (!hasTeam || !supported()) { block.classList.toggle('hidden', !hasTeam || !isIosNotInstalled()); if (hasTeam && isIosNotInstalled()) { btn.classList.add('hidden'); help.textContent = 'Sur iPhone : ajoute l’appli à l’écran d’accueil (Partager → Voir plus → Sur l’écran d’accueil) pour recevoir les notifications.'; } return; }
    block.classList.remove('hidden'); btn.classList.remove('hidden');
    const sub = await current();
    const on = !!sub && Notification.permission === 'granted';
    btn.textContent = on ? 'Désactiver les notifications' : 'Activer les notifications';
    btn.classList.toggle('on', on);
    help.textContent = on ? 'Tu seras prévenu des convocations, des compos et des nouvelles stratégies de ton équipe.' : Notification.permission === 'denied' ? 'Notifications bloquées dans le navigateur : autorise-les dans les réglages du site.' : 'Reçois une alerte sur cet appareil pour les convocations, les compos et les nouvelles stratégies.';
    btn.onclick = () => (on ? disable() : enable()).catch(e => { console.warn(e); help.textContent = 'Erreur : ' + e.message; });
  }

  // Appelée après une publication / proposition : envoie la notification aux membres concernés
  async function notify(drawingId, kind) {
    const A = acc(); if (!A || !A.isLoggedIn() || !A.sb.functions) return;
    try { const { data, error } = await A.sb.functions.invoke('push-notify', { body: Object.assign({ drawing_id: drawingId, kind }, A.user().id !== A.authUser().id ? { as_user: A.user().id } : {}) }); if (error) console.warn('push-notify', error); else if (data && data.sent) console.log('push envoyées :', data.sent); }
    catch (e) { console.warn('push-notify', e); }
  }

  /* Première connexion (puis au plus une fois par semaine tant que la personne n'a pas choisi) :
     on explique pourquoi les notifications comptent avant que le navigateur ne pose sa question. */
  let asking = false;
  async function maybeAsk() {
    if (window.RugbyDemo && window.RugbyDemo.isOn()) return;   // la démo ne demande pas les notifications
    const A = acc(); if (asking || !A || !A.isLoggedIn() || !A.team()) return;
    if (await nudge(A)) return;
    const key = 'push-asked-' + A.authUser().id;
    let last = 0; try { last = +localStorage.getItem(key) || 0; } catch (e) {}
    if (Date.now() - last < 7 * 86400000) return;
    const iosTip = isIosNotInstalled();
    if (!iosTip && (!supported() || Notification.permission !== 'default')) return;
    if (!iosTip && await isOn()) return;
    asking = true;
    try { localStorage.setItem(key, String(Date.now())); } catch (e) {}
    const D = window.RugbyDialog;
    const why = 'Tu seras prévenu dès qu’une convocation, une relance avant le match, une compo ou une nouvelle stratégie arrive. Sans notifications, tu risques de rater un rendez-vous de l’équipe.';
    if (iosTip) await D.confirm(why + '\n\nSur iPhone, ajoute d’abord l’appli à l’écran d’accueil (bouton Partager → « Sur l’écran d’accueil »), ouvre-la depuis cette icône, puis active les notifications dans la page Compte.', { title: 'Reste informé', ok: 'Compris', cancel: 'Plus tard' });
    else if (await D.confirm(why, { title: 'Activer les notifications ?', ok: 'Activer les notifications', cancel: 'Plus tard' })) {
      try { await enable(); } catch (e) { console.warn(e); }
    }
    asking = false;
  }

  /** Relance du super-admin (« Active les notifications ») : une fenêtre à la prochaine ouverture, même si on a déjà dit « Plus tard ».
      Sur un appareil où elles sont déjà actives, rien ne s'affiche. Renvoie true si la fenêtre a été montrée. */
  async function nudge(A) {
    let row = null;
    try { const r = await A.sb.from('push_nudges').select('nudged_at, seen_at').eq('user_id', A.authUser().id).maybeSingle(); row = r.data; } catch (e) { return false; }
    if (!row || row.seen_at) return false;
    if (await isOn()) { A.sb.rpc('push_nudge_seen').then(() => {}, () => {}); return false; }
    asking = true;
    const D = window.RugbyDialog;
    const why = 'Tu n’as pas activé les notifications. Sans elles, tu risques de rater une convocation, un rappel la veille du match ou une compo.';
    try {
      if (isIosNotInstalled()) await D.confirm(why + '\n\nSur iPhone, ajoute d’abord l’appli à l’écran d’accueil : bouton Partager, puis « Voir plus », puis « Sur l’écran d’accueil ». Ouvre-la depuis cette icône et active les notifications dans la page Compte.', { title: 'Active les notifications', ok: 'Compris', cancel: 'Plus tard' });
      else if (!supported()) await D.confirm(why + '\n\nCe navigateur ne les gère pas : ouvre l’appli dans Chrome (Android) ou Safari (iPhone).', { title: 'Active les notifications', ok: 'Compris', cancel: 'Plus tard' });
      else if (Notification.permission === 'denied') await D.confirm(why + '\n\nElles sont bloquées sur cet appareil : autorise-les dans les réglages du téléphone (ou du site dans le navigateur), puis reviens dans Compte → Notifications.', { title: 'Active les notifications', ok: 'Compris', cancel: 'Plus tard' });
      else if (await D.confirm(why, { title: 'Active les notifications', ok: 'Activer les notifications', cancel: 'Plus tard' })) {
        try { await enable(); } catch (e) { console.warn(e); }
      }
      try { localStorage.setItem('push-asked-' + A.authUser().id, String(Date.now())); } catch (e) {}
      await A.sb.rpc('push_nudge_seen');
    } catch (e) { console.warn(e); }
    asking = false;
    return true;
  }

  async function nudgeOnOpen() {
    if (window.RugbyDemo && window.RugbyDemo.isOn()) return;
    const A = acc(); if (asking || !A || !A.isLoggedIn || !A.isLoggedIn() || !A.sb) return;
    await nudge(A);
  }

  /** Notifications actives sur cet appareil (pour la liste de démarrage). */
  async function isOn() { if (!supported()) return false; try { const sub = await current(); return !!sub && Notification.permission === 'granted'; } catch (e) { return false; } }
  const canAsk = () => supported() && Notification.permission !== 'denied';

  window.RugbyPush = { enable, disable, renderButton, notify, supported, b64url, isOn, canAsk, isIosNotInstalled, maybeAsk, nudgeOnOpen };
})();
