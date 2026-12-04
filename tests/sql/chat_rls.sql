-- Tests des règles d'accès des discussions entre joueurs (base de test uniquement). Tout est annulé à la fin :
-- le bloc se termine par une exception « BILAN … » qui annule la transaction et affiche le résultat.
do $$
declare
  pres uuid := '10000000-0000-4000-8000-000000000003';   -- bureau
  coach uuid := '10000000-0000-4000-8000-000000000001';  -- coach Séniors
  j1 uuid := '10000000-0000-4000-8000-000000000101';
  j2 uuid := '10000000-0000-4000-8000-000000000102';
  j3 uuid := '10000000-0000-4000-8000-000000000103';
  parent uuid := '10000000-0000-4000-8000-000000000004';
  club uuid := '20000000-0000-4000-8000-000000000001';
  kid uuid; cid uuid; cid2 uuid; gid uuid; m1 uuid := gen_random_uuid(); m2 uuid := gen_random_uuid(); rid uuid; n int; t text; ok int := 0; ko text := '';
begin
  select id into kid from profiles where guardian_id = parent limit 1;
  update clubs set settings = coalesce(settings, '{}'::jsonb) - 'chat' where id = club;

  -- 1. Désactivé par défaut : impossible de commencer
  perform set_config('request.jwt.claims', json_build_object('sub', j1, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.chat_confirm_adult();
  begin perform public.chat_start(club, array[j2], null); ko := ko || ' | discussion possible alors que désactivé'; exception when others then ok := ok + 1; end;
  reset role;
  -- 2. Un coach (pas du bureau) ne peut pas activer ; le bureau oui
  perform set_config('request.jwt.claims', json_build_object('sub', coach, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.chat_set_enabled(club, true); ko := ko || ' | un coach a activé les discussions'; exception when others then ok := ok + 1; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pres, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.chat_set_enabled(club, true); perform public.chat_confirm_adult();
  reset role;
  if public.chat_enabled(club) then ok := ok + 1; else ko := ko || ' | activation du bureau sans effet'; end if;
  -- 3. Sans la case « 18 ans ou plus » : refusé ; un mineur ne peut pas la cocher
  perform set_config('request.jwt.claims', json_build_object('sub', j2, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.chat_start(club, array[j1], null); ko := ko || ' | discussion sans confirmation 18 ans'; exception when others then ok := ok + 1; end;
  perform public.chat_confirm_adult();
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', j3, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.chat_confirm_adult();
  reset role;
  if kid is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', kid, 'role', 'authenticated')::text, true); set local role authenticated;
    begin perform public.chat_confirm_adult(); ko := ko || ' | un jeune a confirmé avoir 18 ans'; exception when others then ok := ok + 1; end;
    reset role;
  end if;

  -- 4. Joueur 1 → joueur 2 : conversation directe (réutilisée), message
  perform set_config('request.jwt.claims', json_build_object('sub', j1, 'role', 'authenticated')::text, true); set local role authenticated;
  cid := public.chat_start(club, array[j2], null);
  cid2 := public.chat_start(club, array[j2], null);
  if cid = cid2 then ok := ok + 1; else ko := ko || ' | conversation directe dupliquée'; end if;
  perform public.chat_send(cid, m1, 'Salut, tu passes me prendre ?');
  perform public.chat_send(cid, m1, 'Salut, tu passes me prendre ?');   -- renvoi hors connexion : pas de doublon
  select count(*) into n from conversation_messages where conversation_id = cid;
  if n = 1 then ok := ok + 1; else ko := ko || ' | renvoi doublé : ' || n; end if;
  begin perform public.chat_start(club, array[kid], null); ko := ko || ' | discussion avec un jeune'; exception when others then ok := ok + 1; end;
  select count(*) into n from public.chat_people(club) p where p.user_id = kid;
  if n = 0 then ok := ok + 1; else ko := ko || ' | un jeune dans la liste des personnes'; end if;
  begin insert into conversation_messages (conversation_id, author_id, body) values (cid, j1, 'direct'); ko := ko || ' | écriture directe dans la table'; exception when others then ok := ok + 1; end;
  reset role;

  -- 5. Lecture : participants seulement (ni joueur 3, ni bureau, ni coach)
  perform set_config('request.jwt.claims', json_build_object('sub', j2, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from conversation_messages where conversation_id = cid;
  if n = 1 then ok := ok + 1; else ko := ko || ' | le participant ne lit pas'; end if;
  reset role;
  foreach t in array array[j3::text, pres::text, coach::text] loop
    perform set_config('request.jwt.claims', json_build_object('sub', t, 'role', 'authenticated')::text, true); set local role authenticated;
    select count(*) into n from conversation_messages where conversation_id = cid;
    select n + count(*) into n from conversations where id = cid;
    select n + count(*) into n from conversation_members where conversation_id = cid;
    reset role;
    if n = 0 then ok := ok + 1; else ko := ko || ' | ' || t || ' lit une discussion dont il ne fait pas partie'; end if;
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', j3, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.chat_send(cid, null, 'intrus'); ko := ko || ' | un non-participant écrit'; exception when others then ok := ok + 1; end;
  begin perform public.chat_edit(m1, 'modifié par un autre'); ko := ko || ' | un autre modifie'; exception when others then ok := ok + 1; end;
  reset role;

  -- 6. Signalement par joueur 2 : masqué tout de suite ; le bureau lit le texte ; joueur 3 non
  perform set_config('request.jwt.claims', json_build_object('sub', j2, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.chat_delete(m1); ko := ko || ' | supprime le message d’un autre'; exception when others then ok := ok + 1; end;
  rid := public.chat_report(m1, 'test');
  select body into t from conversation_messages where id = m1;
  reset role;
  if t = '' then ok := ok + 1; else ko := ko || ' | message signalé encore lisible'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', j3, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from conversation_reports; select n + count(*) into n from public.chat_reports(club);
  reset role;
  if n = 0 then ok := ok + 1; else ko := ko || ' | un joueur voit les signalements'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', pres, 'role', 'authenticated')::text, true); set local role authenticated;
  select original_body into t from public.chat_reports(club) r where r.id = rid;
  if t = 'Salut, tu passes me prendre ?' then ok := ok + 1; else ko := ko || ' | le bureau ne voit pas le message signalé'; end if;
  perform public.chat_moderate(rid, 'restored');
  reset role;
  select body into t from conversation_messages where id = m1;
  if t = 'Salut, tu passes me prendre ?' then ok := ok + 1; else ko := ko || ' | rétablissement sans effet'; end if;

  -- 7. Auteur : modifie et supprime son message
  perform set_config('request.jwt.claims', json_build_object('sub', j1, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.chat_edit(m1, 'Modifié');
  perform public.chat_send(cid, m2, 'À supprimer');
  perform public.chat_delete(m2);
  update conversation_members set muted = true where conversation_id = cid;   -- ne touche que ma ligne
  reset role;
  select count(*) into n from conversation_members where conversation_id = cid and muted;
  if n = 1 then ok := ok + 1; else ko := ko || ' | réglage appliqué à l’autre participant'; end if;
  if (select deleted_at is not null and body = '' from conversation_messages where id = m2) then ok := ok + 1; else ko := ko || ' | suppression par l’auteur sans effet'; end if;

  -- 8. Blocage : joueur 2 bloque joueur 1 → plus d'envoi, plus de nouvelle discussion
  perform set_config('request.jwt.claims', json_build_object('sub', j2, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.chat_block(j1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', j1, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.chat_send(cid, null, 'encore moi'); ko := ko || ' | envoi à une personne qui m’a bloqué'; exception when others then ok := ok + 1; end;
  select count(*) into n from public.chat_people(club) p where p.user_id = j2;
  if n = 0 then ok := ok + 1; else ko := ko || ' | personne bloquée proposée'; end if;
  -- 9. Groupe joueur 1 + joueur 3 + présidente
  gid := public.chat_start(club, array[j3, pres], 'Covoit');
  reset role;
  -- tout le test tient dans la même transaction (même heure) : joueur 3 est censé être entré dans le groupe avant le message
  update conversation_members set last_read_at = now() - interval '1 hour' where conversation_id = gid;
  perform set_config('request.jwt.claims', json_build_object('sub', j1, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.chat_send(gid, null, 'Départ 13h');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', j3, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from conversation_messages where conversation_id = gid;
  select unread into n from public.chat_list(club) where id = gid;
  reset role;
  if n = 1 then ok := ok + 1; else ko := ko || ' | non lu du groupe : ' || coalesce(n::text, 'aucun'); end if;
  -- 10. Couper les discussions du club : plus rien ne s'envoie
  update clubs set settings = settings || '{"chat": false}' where id = club;
  perform set_config('request.jwt.claims', json_build_object('sub', j3, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.chat_send(gid, null, 'après coupure'); ko := ko || ' | envoi après désactivation'; exception when others then ok := ok + 1; end;
  reset role;

  raise exception 'BILAN : % vérifications réussies%', ok, case when ko = '' then ', aucun échec' else ' ; ÉCHECS :' || ko end;
end $$;
