-- Agenda du club : un événement du club peut être réservé à certains publics, cumulables
-- (bureau, coachs et staff, joueurs, parents). Sans choix : tout le club le voit. Le bureau voit toujours tout.

alter table public.club_events add column if not exists audience text[]
  check (audience is null or audience <@ array['bureau', 'staff', 'joueurs', 'parents']::text[]);

-- La personne connectée fait-elle partie d'un des publics de l'événement ?
create or replace function public.club_event_visible(c uuid, aud text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select aud is null or cardinality(aud) = 0 or public.is_club_admin(c)
    or ('staff' = any(aud) and exists (select 1 from team_members m join teams t on t.id = m.team_id
          where t.club_id = c and m.user_id = auth.uid() and m.status = 'active' and m.role in ('coach', 'admin')))
    or ('joueurs' = any(aud) and exists (select 1 from team_members m join teams t on t.id = m.team_id
          where t.club_id = c and m.user_id = auth.uid() and m.status = 'active' and (m.role = 'player' or m.plays)))
    or ('parents' = any(aud) and exists (select 1 from team_members m join teams t on t.id = m.team_id join profiles k on k.id = m.user_id
          where t.club_id = c and k.guardian_id = auth.uid() and m.status = 'active')) $$;

drop policy if exists club_events_select on public.club_events;
create policy club_events_select on public.club_events for select to authenticated
  using (public.in_club(club_id) and public.club_event_visible(club_id, audience));

-- Programme du club : mêmes règles pour les événements du club, et le public renvoyé (badge « Bureau »…)
create or replace function public.club_program(p_club uuid, p_from timestamptz, p_to timestamptz) returns json
language plpgsql stable security definer set search_path = public as $$
declare t_to timestamptz := least(p_to, p_from + interval '62 days'); out json;
begin
  if not public.in_club(p_club) then return '[]'::json; end if;
  select coalesce(json_agg(x order by x.starts_at), '[]'::json) into out from (
    select 'team' as source, e.id, e.team_id, t.name as team_name, e.kind, e.title, e.opponent, e.home,
           e.starts_at, null::timestamptz as ends_at, e.location, e.cancelled, null::text as notes, null::text[] as audience
    from team_events e join teams t on t.id = e.team_id
    where t.club_id = p_club and e.starts_at >= p_from and e.starts_at < t_to
    union all
    select 'club', c.id, null, null, c.kind, c.title, null, null, c.starts_at, c.ends_at, c.location, false, c.notes, c.audience
    from club_events c
    where c.club_id = p_club and c.starts_at < t_to and coalesce(c.ends_at, c.starts_at) >= p_from
      and public.club_event_visible(p_club, c.audience)
  ) x;
  return out;
end $$;
