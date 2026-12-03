-- Tests des règles d'accès des messages (base de test uniquement). Tout est annulé à la fin :
-- le bloc se termine par une exception « BILAN … » qui annule la transaction et affiche le résultat.
do $$
declare
  pres uuid := '10000000-0000-4000-8000-000000000003';   -- bureau
  coach uuid := '10000000-0000-4000-8000-000000000001';  -- coach Séniors
  adm uuid := '10000000-0000-4000-8000-000000000002';    -- admin Séniors, coach U16
  j1 uuid := '10000000-0000-4000-8000-000000000101';
  j2 uuid := '10000000-0000-4000-8000-000000000102';
  j3 uuid := '10000000-0000-4000-8000-000000000103';
  parent uuid := '10000000-0000-4000-8000-000000000004';
  club uuid := '20000000-0000-4000-8000-000000000001';
  sen uuid; u16 uuid; demo uuid; m_club uuid; m_coach uuid; m_u16 uuid; m_bureau uuid; n int; ok int := 0; ko text := '';
begin
  select id into sen from teams where club_id = club and name = 'Séniors';
  select id into u16 from teams where club_id = club and name = 'U16';
  select m.user_id into demo from team_members m where m.team_id::text like 'd0000000-0000-4000-8000-%' limit 1;

  -- 1. Bureau : à tout le club
  perform set_config('request.jwt.claims', json_build_object('sub', pres, 'role', 'authenticated')::text, true); set local role authenticated;
  m_club := (public.send_message(club, null, true, 'Test club', 'Bonjour', null, null, null, false, null, true, true, null, null, null) ->> 'id')::uuid;
  -- 2. Bureau : aux parents des U16
  m_bureau := (public.send_message(club, null, false, 'Test parents U16', 'Info', array[u16], array['parents'], null, false, null, false, true, null, null, null) ->> 'id')::uuid;
  reset role;
  select count(*) into n from message_recipients where message_id = m_club;
  if n >= 20 then ok := ok + 1; else ko := ko || ' | club : ' || n || ' destinataires'; end if;
  select count(*) into n from message_recipients where message_id = m_club and user_id = parent and for_kid is not null;
  if n = 1 then ok := ok + 1; else ko := ko || ' | le parent ne reçoit pas pour son jeune'; end if;
  select count(*) into n from message_recipients r join profiles p on p.id = r.user_id where r.message_id = m_club and p.guardian_id is not null;
  if n = 0 then ok := ok + 1; else ko := ko || ' | un jeune géré reçoit lui-même'; end if;
  select count(*) into n from message_recipients where message_id = m_bureau;
  if n = 1 and exists (select 1 from message_recipients where message_id = m_bureau and user_id = parent) then ok := ok + 1; else ko := ko || ' | public parents U16 : ' || n; end if;

  -- 3. Coach : à deux joueurs choisis
  perform set_config('request.jwt.claims', json_build_object('sub', coach, 'role', 'authenticated')::text, true); set local role authenticated;
  m_coach := (public.send_message(club, sen, false, 'Test coach', 'Rdv 18h', null, null, array[j1, j2], false, null, true, true, null, null, null) ->> 'id')::uuid;
  begin perform public.send_message(club, u16, false, 'Interdit', '', null, null, null, false, null, false, true, null, null, null); ko := ko || ' | coach Séniors a écrit aux U16';
  exception when others then ok := ok + 1; end;
  reset role;
  select count(*) into n from message_recipients where message_id = m_coach;
  if n = 2 then ok := ok + 1; else ko := ko || ' | sélection : ' || n; end if;

  -- 4. Joueur non visé : ne voit pas le message du coach
  perform set_config('request.jwt.claims', json_build_object('sub', j3, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from messages where id = m_coach; if n = 0 then ok := ok + 1; else ko := ko || ' | j3 voit le message du coach'; end if;
  select count(*) into n from messages where id = m_club; if n = 1 then ok := ok + 1; else ko := ko || ' | j3 ne voit pas le message du club'; end if;
  begin perform public.send_message(club, sen, false, 'Interdit', '', null, null, null, false, null, false, true, null, null, null); ko := ko || ' | un joueur a envoyé';
  exception when others then ok := ok + 1; end;
  reset role;

  -- 5. Joueur 1 répond ; joueur 2 ne voit pas la réponse ; coach et admin (staff) la voient ; le bureau non
  perform set_config('request.jwt.claims', json_build_object('sub', j1, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.mark_message_read(m_coach); perform public.ack_message(m_coach);
  perform public.reply_message(m_coach, j1, 'Je serai en retard');
  begin perform public.reply_message(m_coach, j2, 'dans le fil d’un autre'); ko := ko || ' | j1 écrit dans le fil de j2';
  exception when others then ok := ok + 1; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', j2, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from message_replies where message_id = m_coach; if n = 0 then ok := ok + 1; else ko := ko || ' | j2 voit la réponse de j1'; end if;
  select count(*) into n from message_recipients where message_id = m_coach; if n = 1 then ok := ok + 1; else ko := ko || ' | j2 voit les lectures des autres'; end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from message_replies where message_id = m_coach; if n = 1 then ok := ok + 1; else ko := ko || ' | le staff ne voit pas la réponse'; end if;
  perform public.reply_message(m_coach, j1, 'Pas de souci');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pres, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from message_replies where message_id = m_coach; if n = 0 then ok := ok + 1; else ko := ko || ' | le bureau lit les réponses d’un message de coach'; end if;
  select count(*) into n from public.message_stats(m_coach) where read_at is not null and ack_at is not null; if n = 1 then ok := ok + 1; else ko := ko || ' | stats lu/confirmé'; end if;
  reset role;

  -- 6. Réponses désactivées
  perform set_config('request.jwt.claims', json_build_object('sub', pres, 'role', 'authenticated')::text, true); set local role authenticated;
  update messages set allow_replies = false where id = m_club;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', j3, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.reply_message(m_club, j3, 'non'); ko := ko || ' | réponse acceptée malgré « pas de réponse »';
  exception when others then ok := ok + 1; end;
  -- Un joueur ne peut ni modifier ni supprimer le message d'un autre
  update messages set title = 'piraté' where id = m_club;
  delete from messages where id = m_club;
  reset role;
  if exists (select 1 from messages where id = m_club and title = 'Test club') then ok := ok + 1; else ko := ko || ' | un joueur a modifié ou supprimé'; end if;

  -- 7. Autre club (démo) : ne voit rien
  if demo is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', demo, 'role', 'authenticated')::text, true); set local role authenticated;
    select count(*) into n from messages where club_id = club; if n = 0 then ok := ok + 1; else ko := ko || ' | un autre club voit les messages'; end if;
    select count(*) into n from message_replies; if n = 0 then ok := ok + 1; else ko := ko || ' | un autre club voit des réponses'; end if;
    reset role;
  end if;

  -- 8. Parent : voit le message pour son jeune et peut répondre dans son fil
  perform set_config('request.jwt.claims', json_build_object('sub', parent, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from messages where id in (m_club, m_bureau); if n = 2 then ok := ok + 1; else ko := ko || ' | parent : ' || n || ' messages'; end if;
  perform public.reply_message(m_bureau, parent, 'Merci');
  select count(*) into n from messages where id = m_coach; if n = 0 then ok := ok + 1; else ko := ko || ' | le parent voit un message qui ne le concerne pas'; end if;
  reset role;

  -- 9. Le bureau peut supprimer le message d'un coach
  perform set_config('request.jwt.claims', json_build_object('sub', pres, 'role', 'authenticated')::text, true); set local role authenticated;
  delete from messages where id = m_coach;
  reset role;
  if not exists (select 1 from messages where id = m_coach) then ok := ok + 1; else ko := ko || ' | le bureau ne peut pas supprimer'; end if;

  raise exception 'BILAN : % vérifications réussies%', ok, case when ko = '' then ', aucun échec' else ' ; ÉCHECS :' || ko end;
end $$;
