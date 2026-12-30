/* Covoiturage d'un déplacement : qui prend sa voiture, d'où, à quelle heure, et qui monte avec.
   Affiché sur la fiche d'un match à l'extérieur ou d'un rendez-vous. Tables event_rides et ride_passengers. */
(function () {
  'use strict';
  const E = window.RugbyEditor;
  const A = window.RugbyAccount;
  if (!A || !A.isActive()) { window.RugbyRides = { block: async () => null }; return; }
  const sb = A.sb;
  const track = (name, props) => { if (window.RugbyTrack) window.RugbyTrack.track(name, props); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const btn = (label, cls, fn) => { const b = el('button', 'btn ' + cls); b.type = 'button'; b.textContent = label; b.onclick = async e => { e.stopPropagation(); b.disabled = true; try { await fn(b); } finally { b.disabled = false; } }; return b; };
  const hour = t => (t ? t.slice(0, 5).replace(':', 'h') : '');
  const concerned = ev => !ev.cancelled && ((ev.kind === 'match' && ev.home === false) || ev.kind === 'other');

  /** Bloc « Covoiturage » (null si l'événement n'est pas un déplacement). people : [{ id, name }] de l'équipe. */
  async function block(ev, people) {
    // Équipes jeunes : pas de covoiturage tant que la règle pour les mineurs n'est pas décidée (bloqué aussi en base, 0047)
    if (!concerned(ev) || (A.team() || {}).youth) return null;
    const box = el('div', 'ev-detail rides');
    return (await fill(box, ev, people)) ? box : null;
  }
  async function fill(box, ev, people) {
    const [{ data: rides, error }, { data: taken }] = await Promise.all([
      sb.from('event_rides').select('id, driver_id, driver_name, seats, from_place, leaves_at, note').eq('event_id', ev.id).order('created_at'),
      sb.from('ride_passengers').select('ride_id, user_id').eq('event_id', ev.id)
    ]);
    if (error) return false;   // pas de réseau : la fiche reste lisible sans ce bloc
    const past = new Date(ev.starts_at) < Date.now() - 3 * 3600e3;
    if (past && !rides.length) return false;
    const me = A.authUser().id, who = A.user().id, forKid = who !== me;   // un parent conduit lui-même, et réserve pour son jeune
    const name = id => { const p = people.find(x => x.id === id); return p ? p.name : 'Membre'; };
    const again = () => fill(box, ev, people);
    const run = async (q, msg) => { const { error: err } = await q; if (err) E.toast(A.errMsg(err)); else if (msg) E.toast(msg); await again(); return !err; };
    const mine = rides.find(r => r.driver_id === me), seat = (taken || []).find(t => t.user_id === who);
    const inTeam = people.some(p => p.id === who);

    box.replaceChildren();
    const free = rides.reduce((n, r) => n + r.seats - (taken || []).filter(t => t.ride_id === r.id).length, 0);
    box.appendChild(el('div', 'rides-head', `<h3>Covoiturage</h3>${rides.length ? `<span class="muted">${free ? `${free} place${free > 1 ? 's' : ''} libre${free > 1 ? 's' : ''}` : 'complet'}</span>` : ''}`));
    if (!rides.length) box.appendChild(el('p', 'muted', 'Personne ne propose de voiture pour l’instant.'));
    rides.forEach(r => {
      const on = (taken || []).filter(t => t.ride_id === r.id), left = r.seats - on.length, driver = r.driver_id === me;
      const c = el('div', 'ride');
      c.appendChild(el('div', 'ride-top', `<div class="grow"><strong>${esc(r.driver_name)}${driver ? ' (moi)' : ''}</strong><small>${r.leaves_at ? hour(r.leaves_at) + ' · ' : ''}${esc(r.from_place)}</small>${r.note ? `<small>« ${esc(r.note)} »</small>` : ''}</div><span class="ride-free${left ? '' : ' full'}">${left ? `${left} place${left > 1 ? 's' : ''}` : 'Complet'}</span>`));
      if (on.length) {
        const list = el('div', 'ride-people');
        on.forEach(t => {
          const chip = el('span', 'ride-chip', esc(name(t.user_id)));
          if ((driver || A.isStaff()) && t.user_id !== who && !past) {
            const x = el('button', '', '✕'); x.type = 'button'; x.setAttribute('aria-label', `Retirer ${name(t.user_id)} de la voiture`);
            x.onclick = async () => { if (await window.RugbyDialog.confirm(`Retirer ${name(t.user_id)} de cette voiture ? Pense à le prévenir.`, { ok: 'Retirer' })) run(sb.from('ride_passengers').delete().match({ ride_id: r.id, user_id: t.user_id })); };
            chip.appendChild(x);
          }
          list.appendChild(chip);
        });
        c.appendChild(list);
      }
      if (!past) {
        const acts = el('div', 'ev-tools');
        if (driver) {
          acts.append(btn('Modifier', 'outline small', () => form(box, ev, r, again)),
            btn('Ne plus proposer', 'outline small danger', async () => { if (!on.length || await window.RugbyDialog.confirm(`${on.length > 1 ? on.length + ' passagers comptent' : '1 passager compte'} sur toi. Retirer ta voiture ?`, { ok: 'Retirer', danger: true })) await run(sb.from('event_rides').delete().eq('id', r.id), 'Voiture retirée.'); }));
        } else if (seat && seat.ride_id === r.id) acts.appendChild(btn(forKid ? 'Libérer sa place' : 'Libérer ma place', 'outline small', () => run(sb.from('ride_passengers').delete().match({ ride_id: r.id, user_id: who }), 'Place libérée.')));
        else if (left && !seat && inTeam && (!mine || forKid)) acts.appendChild(btn(forKid ? `Réserver pour ${name(who).split(' ')[0]}` : 'Prendre une place', 'primary small', async () => { if (await run(sb.from('ride_passengers').insert({ ride_id: r.id, user_id: who }), 'Place réservée.')) track('ride_join'); }));
        if (acts.children.length) c.appendChild(acts);
      }
      box.appendChild(c);
    });
    if (!mine && !past) box.appendChild(btn('Proposer ma voiture', rides.length ? 'outline' : 'secondary', () => form(box, ev, null, again)));
    return true;
  }

  function form(box, ev, ride, done) {
    const f = el('form', 'ride-form'), r = ride || { seats: 3, from_place: '', leaves_at: '', note: '' };
    f.innerHTML = `<label>Lieu de départ<input name="from" required maxlength="80" placeholder="Parking du stade, gare…"></label>
      <div class="se-2"><label>Heure de départ<input name="at" type="time"></label><label>Places pour les autres<select name="seats" class="select">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}">${n}</option>`).join('')}</select></label></div>
      <label>Précision (facultatif)<input name="note" maxlength="140" placeholder="Retour après la 3e mi-temps, coffre plein…"></label><div class="ev-tools"><button class="btn primary" type="submit">${ride ? 'Enregistrer' : 'Proposer ma voiture'}</button></div>`;
    const v = f.elements; v.from.value = r.from_place; v.at.value = (r.leaves_at || '').slice(0, 5); v.seats.value = String(r.seats); v.note.value = r.note || '';
    f.lastChild.appendChild(btn('Annuler', 'ghost', done));
    f.onsubmit = async e => {
      e.preventDefault();
      const row = { from_place: v.from.value.trim(), leaves_at: v.at.value || null, seats: +v.seats.value, note: v.note.value.trim() || null };
      if (!row.from_place) return v.from.focus();
      const b = f.querySelector('[type=submit]'); b.disabled = true;
      const { error } = ride ? await sb.from('event_rides').update(row).eq('id', ride.id) : await sb.from('event_rides').insert(Object.assign({ event_id: ev.id }, row));
      b.disabled = false;
      if (error) return E.toast(A.errMsg(error));
      track(ride ? 'ride_edit' : 'ride_offer', { seats: row.seats }); E.toast(ride ? 'Voiture mise à jour.' : 'Merci ! Ta voiture est proposée à l’équipe.');
      done();
    };
    box.replaceChildren(el('div', 'rides-head', `<h3>${ride ? 'Modifier ma voiture' : 'Proposer ma voiture'}</h3>`), f); v.from.focus();
  }
  window.RugbyRides = { block };
})();
