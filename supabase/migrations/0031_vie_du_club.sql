-- Vie du club : événements du club (soirée, tournoi, réunion…) créés par le bureau, et programme du club
-- (matchs et entraînements de toutes les équipes + événements du club) visible par les membres du club seulement.

-- Membre du club : au club, ou dans une de ses équipes (un jeune compte pour son parent, comme ailleurs)
create or replace function public.in_club(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_club_member(c) or exists (
    select 1 from team_members m join teams t on t.id = m.team_id
    where t.club_id = c and m.user_id in (select public.my_ids()) and m.status = 'active') $$;

create table if not exists public.club_events (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  kind text not null default 'autre' check (kind in ('soiree', 'tournoi', 'reunion', 'autre')),
  title text not null check (length(trim(title)) between 1 and 80),
  starts_at timestamptz not null,
  ends_at timestamptz check (ends_at is null or ends_at >= starts_at),
  location text check (location is null or length(location) <= 200),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists club_events_club_start on public.club_events (club_id, starts_at);

alter table public.club_events enable row level security;
create policy club_events_select on public.club_events for select to authenticated using (public.in_club(club_id));
create policy club_events_insert on public.club_events for insert to authenticated with check (public.is_club_admin(club_id));
create policy club_events_update on public.club_events for update to authenticated using (public.is_club_admin(club_id)) with check (public.is_club_admin(club_id));
create policy club_events_delete on public.club_events for delete to authenticated using (public.is_club_admin(club_id));

create or replace function public.club_events_touch() returns trigger
language plpgsql set search_path = public as $$ begin new.updated_at := now(); return new; end $$;
create or replace trigger club_events_touch before update on public.club_events for each row execute function public.club_events_touch();

-- Programme du club sur une période (62 jours au plus) : événements de toutes les équipes du club et du club lui-même.
-- Lecture seule et limitée (pas les réponses ni les notes des équipes) : les membres d'une équipe voient ce que font les autres.
create or replace function public.club_program(p_club uuid, p_from timestamptz, p_to timestamptz) returns json
language plpgsql stable security definer set search_path = public as $$
declare t_to timestamptz := least(p_to, p_from + interval '62 days'); out json;
begin
  if not public.in_club(p_club) then return '[]'::json; end if;
  select coalesce(json_agg(x order by x.starts_at), '[]'::json) into out from (
    select 'team' as source, e.id, e.team_id, t.name as team_name, e.kind, e.title, e.opponent, e.home,
           e.starts_at, null::timestamptz as ends_at, e.location, e.cancelled, null::text as notes
    from team_events e join teams t on t.id = e.team_id
    where t.club_id = p_club and e.starts_at >= p_from and e.starts_at < t_to
    union all
    select 'club', c.id, null, null, c.kind, c.title, null, null, c.starts_at, c.ends_at, c.location, false, c.notes
    from club_events c
    where c.club_id = p_club and c.starts_at < t_to and coalesce(c.ends_at, c.starts_at) >= p_from
  ) x;
  return out;
end $$;
revoke execute on function public.club_program(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.club_program(uuid, timestamptz, timestamptz) to authenticated;
