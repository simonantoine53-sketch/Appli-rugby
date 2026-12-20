-- Tableau de bord super-admin : qui n'a pas activé les notifications, par club et par équipe,
-- pour savoir qui relancer. Réservé au super-admin (aucune donnée nouvelle, rien de visible par les autres).
-- « Activé » = au moins un appareil abonné. Un jeune (compte géré par un parent) est couvert par les appareils de son parent.
-- Les comptes du club démo sont exclus (vues du schéma « stats »).

create or replace function public.admin_push_missing() returns json
language plpgsql stable security definer set search_path = stats, public as $f$
declare out json;
begin
  if not public.is_superadmin() then raise exception 'Réservé au super-admin'; end if;
  with people as (
    -- membres d'un club (avec ou sans équipe)
    select cm.club_id, cm.user_id from club_members cm
    union
    -- membres actifs d'une équipe (club de l'équipe, ou aucun club)
    select t.club_id, tm.user_id from team_members tm join teams t on t.id = tm.team_id where tm.status = 'active'
  ), covered as (
    select p.id, (exists (select 1 from public.push_subscriptions s where s.user_id = p.id)
               or (p.guardian_id is not null and exists (select 1 from public.push_subscriptions s where s.user_id = p.guardian_id))) ok
    from profiles p where p.id in (select user_id from people)
  ), rows as (
    select pe.club_id, pe.user_id, pr.display_name, g.display_name guardian, a.day last_day,
      (select string_agg(t.name, ' · ' order by t.name) from team_members tm join teams t on t.id = tm.team_id
        where tm.user_id = pe.user_id and tm.status = 'active' and t.club_id is not distinct from pe.club_id) teams
    from people pe
    join covered c on c.id = pe.user_id and not c.ok
    join profiles pr on pr.id = pe.user_id
    left join public.profiles g on g.id = pr.guardian_id
    left join public.activity_last a on a.user_id = coalesce(pr.guardian_id, pe.user_id)
  )
  select coalesce(json_agg(json_build_object(
      'club', coalesce(cl.name, 'Sans club'),
      'total', (select count(distinct x.user_id) from people x where x.club_id is not distinct from grp.club_id),
      'people', grp.people) order by cl.name nulls last), '[]'::json) into out
  from (
    select r.club_id, json_agg(json_build_object('name', r.display_name, 'guardian', r.guardian, 'teams', r.teams, 'last', r.last_day)
             order by r.teams nulls first, r.display_name) people
    from rows r group by r.club_id
  ) grp
  left join clubs cl on cl.id = grp.club_id;
  return out;
end $f$;
revoke execute on function public.admin_push_missing() from anon, public;
grant execute on function public.admin_push_missing() to authenticated;
