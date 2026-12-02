-- Stats de match (fiche des coachs) : une fiche par match, saisie par le staff (en direct ou après coup), lue par toute l'équipe.
-- data = { players: [{ key, user_id, name, num, minutes, tk_ok, tk_ko, tk_help, lost, rec, breaks, fouls, tries, conv, pen, drop, yellow, red }],
--          team: { touche: { won, lost, stolen, opp }, melee: { won, lost, stolen, opp } } }
-- Un joueur sans compte (nom tapé sur la feuille de match) a user_id null : on le reconnaît par son nom (key).

create table if not exists public.match_stats (
  event_id uuid primary key references public.team_events(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 100000),
  updated_by uuid default auth.uid() references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists match_stats_team_idx on public.match_stats (team_id);

alter table public.match_stats enable row level security;
create policy match_stats_select on public.match_stats for select to authenticated using (public.is_member(team_id));
-- Le staff de l'équipe (ou le bureau du club), et seulement pour un match de cette équipe
create policy match_stats_insert on public.match_stats for insert to authenticated
  with check (public.is_staff(team_id) and exists (select 1 from team_events e where e.id = event_id and e.team_id = match_stats.team_id and e.kind = 'match'));
create policy match_stats_update on public.match_stats for update to authenticated
  using (public.is_staff(team_id))
  with check (public.is_staff(team_id) and exists (select 1 from team_events e where e.id = event_id and e.team_id = match_stats.team_id and e.kind = 'match'));
create policy match_stats_delete on public.match_stats for delete to authenticated using (public.is_staff(team_id));

create or replace function public.match_stats_touch() returns trigger
language plpgsql set search_path = public as $$ begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
create or replace trigger match_stats_touch before insert or update on public.match_stats for each row execute function public.match_stats_touch();
