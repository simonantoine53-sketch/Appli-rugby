-- Messages : le bureau peut aussi écrire à des personnes choisies du club (cases à cocher), pas seulement à des équipes / publics.
-- send_message : p_team null + p_members non vide → seulement ces personnes, si elles sont bien du club.
create or replace function public.send_message(
  p_club uuid, p_team uuid, p_as_club boolean, p_title text, p_body text,
  p_teams uuid[], p_publics text[], p_members uuid[],
  p_pinned boolean, p_expires timestamptz, p_ack boolean, p_replies boolean,
  p_attachment_path text, p_attachment_name text, p_attachment_type text
) returns json
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); mid uuid; n int; youth_team boolean;
begin
  if me is null then raise exception 'Connecte-toi d’abord'; end if;
  if p_publics is not null and not (p_publics <@ array['bureau', 'staff', 'joueurs', 'parents']) then raise exception 'Public inconnu'; end if;
  if p_attachment_path is not null and split_part(p_attachment_path, '/', 1) <> me::text then raise exception 'Pièce jointe non autorisée'; end if;
  if p_team is null then
    if not public.is_club_admin(p_club) then raise exception 'Réservé au bureau du club'; end if;
    if p_teams is not null and exists (select 1 from unnest(p_teams) x where not exists (select 1 from teams t where t.id = x and t.club_id = p_club)) then raise exception 'Équipe d’un autre club'; end if;
  else
    if not public.is_staff(p_team) or not exists (select 1 from teams t where t.id = p_team and t.club_id = p_club) then raise exception 'Réservé au staff de l’équipe'; end if;
    p_as_club := false;
  end if;

  insert into messages (club_id, team_id, sender_id, as_club, title, body, attachment_path, attachment_name, attachment_type,
                        pinned, expires_at, require_ack, allow_replies, target)
  values (p_club, p_team, me, coalesce(p_as_club, false), trim(p_title), coalesce(p_body, ''), p_attachment_path, p_attachment_name, p_attachment_type,
          coalesce(p_pinned, false), p_expires, coalesce(p_ack, false), coalesce(p_replies, true),
          jsonb_build_object('teams', coalesce(to_jsonb(p_teams), '[]'), 'publics', coalesce(to_jsonb(p_publics), '[]'), 'members', coalesce(to_jsonb(p_members), '[]')))
  returning id into mid;

  create temporary table if not exists _targets (user_id uuid primary key) on commit drop;
  truncate _targets;
  if p_team is not null then
    insert into _targets
      select m.user_id from team_members m where m.team_id = p_team and m.status = 'active'
        and (coalesce(cardinality(p_members), 0) = 0 or m.user_id = any(p_members))
      on conflict do nothing;
  elsif coalesce(cardinality(p_members), 0) > 0 then
    -- Bureau : personnes choisies, membres du club (une équipe du club, le club, ou parent d'un jeune du club)
    insert into _targets
      select u from unnest(p_members) u
      where exists (select 1 from team_members m join teams t on t.id = m.team_id where t.club_id = p_club and m.user_id = u and m.status = 'active')
         or exists (select 1 from club_members cm where cm.club_id = p_club and cm.user_id = u)
         or exists (select 1 from profiles k join team_members m on m.user_id = k.id join teams t on t.id = m.team_id
                    where t.club_id = p_club and k.guardian_id = u and m.status = 'active')
      on conflict do nothing;
  else
    insert into _targets
      select m.user_id from team_members m join teams t on t.id = m.team_id
      where t.club_id = p_club and m.status = 'active'
        and (coalesce(cardinality(p_teams), 0) = 0 or t.id = any(p_teams))
        and (coalesce(cardinality(p_publics), 0) = 0
             or ('staff' = any(p_publics) and m.role in ('coach', 'admin'))
             or ('joueurs' = any(p_publics) and (m.role = 'player' or m.plays)))
      on conflict do nothing;
    if coalesce(cardinality(p_publics), 0) = 0 and coalesce(cardinality(p_teams), 0) = 0 or 'bureau' = any(coalesce(p_publics, '{}')) then
      insert into _targets select cm.user_id from club_members cm where cm.club_id = p_club and cm.role = 'responsable' on conflict do nothing;
    end if;
    if coalesce(cardinality(p_publics), 0) = 0 and coalesce(cardinality(p_teams), 0) = 0 then
      insert into _targets select cm.user_id from club_members cm where cm.club_id = p_club on conflict do nothing;
    end if;
    if 'parents' = any(coalesce(p_publics, '{}')) then
      insert into _targets
        select k.guardian_id from team_members m join teams t on t.id = m.team_id join profiles k on k.id = m.user_id
        where t.club_id = p_club and m.status = 'active' and k.guardian_id is not null
          and (coalesce(cardinality(p_teams), 0) = 0 or t.id = any(p_teams))
        on conflict do nothing;
    end if;
  end if;

  insert into message_recipients (message_id, user_id, for_kid)
    select mid, coalesce(p.guardian_id, t.user_id), case when p.guardian_id is not null then t.user_id end
    from _targets t join profiles p on p.id = t.user_id
    where coalesce(p.guardian_id, t.user_id) <> me
    on conflict (message_id, user_id) do nothing;
  select coalesce(bool_or(t.youth), false) into youth_team from teams t
    where (p_team is not null and t.id = p_team) or (p_team is null and coalesce(cardinality(p_teams), 0) > 0 and t.id = any(p_teams));
  if youth_team then
    insert into message_recipients (message_id, user_id, for_kid)
      select mid, k.guardian_id, k.id from _targets t join profiles k on k.id = t.user_id
      where k.guardian_id is not null and k.guardian_id <> me
      on conflict (message_id, user_id) do nothing;
  end if;

  select count(*) into n from message_recipients where message_id = mid;
  if n = 0 then raise exception 'Aucun destinataire : vérifie ton choix'; end if;
  return json_build_object('id', mid, 'recipients', n);
end $$;

-- Liste des personnes du club, pour les cases à cocher du bureau (nom, équipes, rôle), sans les jeunes gérés (c'est le parent qui reçoit)
create or replace function public.club_people(p_club uuid) returns table (user_id uuid, display_name text, teams text, kind text)
language sql stable security definer set search_path = public as $$
  with people as (
    select m.user_id, t.name as team, m.role from team_members m join teams t on t.id = m.team_id
    where t.club_id = p_club and m.status = 'active'
    union all
    select cm.user_id, null, case when cm.role = 'responsable' then 'bureau' else 'membre' end from club_members cm where cm.club_id = p_club
    union all
    select k.guardian_id, t.name, 'parent' from team_members m join teams t on t.id = m.team_id join profiles k on k.id = m.user_id
    where t.club_id = p_club and m.status = 'active' and k.guardian_id is not null
  )
  select x.user_id, coalesce(p.display_name, 'Membre'), string_agg(distinct x.team, ', '),
         case when bool_or(x.role = 'bureau') then 'bureau' when bool_or(x.role in ('coach', 'admin')) then 'staff'
              when bool_or(x.role = 'parent') and not bool_or(x.role in ('player', 'coach', 'admin')) then 'parent' else 'joueur' end
  from people x join profiles p on p.id = x.user_id
  where public.is_club_admin(p_club) and p.guardian_id is null and x.user_id <> auth.uid()
  group by x.user_id, p.display_name
  order by p.display_name $$;
revoke execute on function public.club_people(uuid) from public, anon;
grant execute on function public.club_people(uuid) to authenticated;
