-- Relance « Active les notifications » : le super-admin relance les membres sans notifications.
-- À sa prochaine ouverture de l'appli, la personne (le parent pour un jeune) voit une fenêtre qui l'invite à les activer.
-- Aucune donnée personnelle nouvelle : seulement la date de relance et la date à laquelle la fenêtre a été vue.

create table if not exists public.push_nudges (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  nudged_at timestamptz not null default now(),
  seen_at timestamptz
);
alter table public.push_nudges enable row level security;
-- Chacun lit sa propre relance ; aucune écriture directe (fonctions ci-dessous)
create policy push_nudges_own_select on public.push_nudges for select to authenticated using (user_id = auth.uid());

-- Super-admin : relancer des personnes (un jeune → son parent, qui reçoit les notifications à sa place)
create or replace function public.admin_push_nudge(p_users uuid[]) returns int
language plpgsql security definer set search_path = public as $f$
declare n int;
begin
  if not public.is_superadmin() then raise exception 'Réservé au super-admin'; end if;
  insert into push_nudges (user_id, nudged_at, seen_at)
    select distinct coalesce(p.guardian_id, p.id), now(), null::timestamptz from profiles p where p.id = any(p_users)
  on conflict (user_id) do update set nudged_at = now(), seen_at = null;
  get diagnostics n = row_count;
  return n;
end $f$;
revoke execute on function public.admin_push_nudge(uuid[]) from anon, public;
grant execute on function public.admin_push_nudge(uuid[]) to authenticated;

-- La personne a vu la fenêtre
create or replace function public.push_nudge_seen() returns void
language sql security definer set search_path = public as $$
  update push_nudges set seen_at = now() where user_id = auth.uid() and seen_at is null $$;
revoke execute on function public.push_nudge_seen() from anon, public;
grant execute on function public.push_nudge_seen() to authenticated;

-- Liste du tableau de bord : on ajoute l'identifiant et la date de relance
create or replace function public.admin_push_missing() returns json
language plpgsql stable security definer set search_path = stats, public as $f$
declare out json;
begin
  if not public.is_superadmin() then raise exception 'Réservé au super-admin'; end if;
  with people as (
    select cm.club_id, cm.user_id from club_members cm
    union
    select t.club_id, tm.user_id from team_members tm join teams t on t.id = tm.team_id where tm.status = 'active'
  ), covered as (
    select p.id, (exists (select 1 from public.push_subscriptions s where s.user_id = p.id)
               or (p.guardian_id is not null and exists (select 1 from public.push_subscriptions s where s.user_id = p.guardian_id))) ok
    from profiles p where p.id in (select user_id from people)
  ), rows as (
    select pe.club_id, pe.user_id, pr.display_name, g.display_name guardian, a.day last_day, n.nudged_at, n.seen_at,
      (select string_agg(t.name, ' · ' order by t.name) from team_members tm join teams t on t.id = tm.team_id
        where tm.user_id = pe.user_id and tm.status = 'active' and t.club_id is not distinct from pe.club_id) teams
    from people pe
    join covered c on c.id = pe.user_id and not c.ok
    join profiles pr on pr.id = pe.user_id
    left join public.profiles g on g.id = pr.guardian_id
    left join public.activity_last a on a.user_id = coalesce(pr.guardian_id, pe.user_id)
    left join public.push_nudges n on n.user_id = coalesce(pr.guardian_id, pe.user_id)
  )
  select coalesce(json_agg(json_build_object(
      'club', coalesce(cl.name, 'Sans club'),
      'total', (select count(distinct x.user_id) from people x where x.club_id is not distinct from grp.club_id),
      'people', grp.people) order by cl.name nulls last), '[]'::json) into out
  from (
    select r.club_id, json_agg(json_build_object('id', r.user_id, 'name', r.display_name, 'guardian', r.guardian, 'teams', r.teams,
             'last', r.last_day, 'nudged', r.nudged_at, 'seen', r.seen_at)
             order by r.teams nulls first, r.display_name) people
    from rows r group by r.club_id
  ) grp
  left join clubs cl on cl.id = grp.club_id;
  return out;
end $f$;
