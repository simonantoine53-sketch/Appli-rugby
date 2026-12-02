-- Agenda du club : « Demander qui sera là » sur un événement du club (soirée, tournoi…).
-- Chacun répond pour lui (Présent / Peut-être / Absent) ; ceux qui voient l'événement voient les réponses.

alter table public.club_events add column if not exists rsvp boolean not null default false;

create table if not exists public.club_event_responses (
  event_id uuid not null references public.club_events(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  status text not null check (status in ('yes', 'maybe', 'no')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

-- L'événement est-il visible par la personne connectée (même règle que club_events), et ouvert aux réponses ?
create or replace function public.club_event_open(e uuid, need_rsvp boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from club_events c where c.id = e and public.in_club(c.club_id)
    and public.club_event_visible(c.club_id, c.audience) and (not need_rsvp or c.rsvp)) $$;

alter table public.club_event_responses enable row level security;
create policy club_responses_select on public.club_event_responses for select to authenticated using (public.club_event_open(event_id, false));
create policy club_responses_insert on public.club_event_responses for insert to authenticated with check (user_id = auth.uid() and public.club_event_open(event_id, true));
create policy club_responses_update on public.club_event_responses for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() and public.club_event_open(event_id, true));
create policy club_responses_delete on public.club_event_responses for delete to authenticated using (user_id = auth.uid());

-- Programme du club : on renvoie aussi « rsvp »
create or replace function public.club_program(p_club uuid, p_from timestamptz, p_to timestamptz) returns json
language plpgsql stable security definer set search_path = public as $$
declare t_to timestamptz := least(p_to, p_from + interval '62 days'); out json;
begin
  if not public.in_club(p_club) then return '[]'::json; end if;
  select coalesce(json_agg(x order by x.starts_at), '[]'::json) into out from (
    select 'team' as source, e.id, e.team_id, t.name as team_name, e.kind, e.title, e.opponent, e.home,
           e.starts_at, null::timestamptz as ends_at, e.location, e.cancelled, null::text as notes, null::text[] as audience, false as rsvp
    from team_events e join teams t on t.id = e.team_id
    where t.club_id = p_club and e.starts_at >= p_from and e.starts_at < t_to
    union all
    select 'club', c.id, null, null, c.kind, c.title, null, null, c.starts_at, c.ends_at, c.location, false, c.notes, c.audience, c.rsvp
    from club_events c
    where c.club_id = p_club and c.starts_at < t_to and coalesce(c.ends_at, c.starts_at) >= p_from
      and public.club_event_visible(p_club, c.audience)
  ) x;
  return out;
end $$;

-- Noms de ceux qui ont répondu (un parent peut n'être dans aucune équipe : son profil n'est pas lisible autrement)
create or replace function public.club_event_who(p_event uuid) returns table (user_id uuid, status text, display_name text)
language sql stable security definer set search_path = public as $$
  select r.user_id, r.status, coalesce(p.display_name, 'Membre')
  from club_event_responses r left join profiles p on p.id = r.user_id
  where r.event_id = p_event and public.club_event_open(p_event, false) $$;
revoke execute on function public.club_event_who(uuid) from public, anon;
grant execute on function public.club_event_who(uuid) to authenticated;
