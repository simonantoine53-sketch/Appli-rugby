-- Séances d'entraînement : une suite d'exercices chronométrés (avec matériel et stratégies liées), rattachée ou non à un
-- entraînement de l'agenda. Préparée par le staff ; visible par toute l'équipe seulement si le coach la montre (shared).
-- data = { goal, target, blocks: [{ id, kind, title, min, notes, drawing_id, gear: { cone: 6, bag: 2 … } }], gear_note }
-- Rien n'est supprimé ni modifié dans l'existant.

create table if not exists public.training_sessions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  -- Une séance au plus par événement ; événement supprimé : la séance reste, réutilisable
  event_id uuid unique references public.team_events(id) on delete set null,
  title text not null check (char_length(title) between 1 and 120),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 60000),
  shared boolean not null default false,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  updated_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists training_sessions_team_idx on public.training_sessions (team_id, updated_at desc);

alter table public.training_sessions enable row level security;
drop policy if exists sessions_select on public.training_sessions;
create policy sessions_select on public.training_sessions for select to authenticated
  using (public.is_staff(team_id) or (shared and public.is_member(team_id)));
drop policy if exists sessions_insert on public.training_sessions;
create policy sessions_insert on public.training_sessions for insert to authenticated
  with check (public.is_staff(team_id) and (event_id is null or public.event_team(event_id) = team_id));
drop policy if exists sessions_update on public.training_sessions;
create policy sessions_update on public.training_sessions for update to authenticated
  using (public.is_staff(team_id))
  with check (public.is_staff(team_id) and (event_id is null or public.event_team(event_id) = team_id));
drop policy if exists sessions_delete on public.training_sessions;
create policy sessions_delete on public.training_sessions for delete to authenticated using (public.is_staff(team_id));

-- Une séance ne change jamais d'équipe ; auteur et dates posés par le serveur
revoke all on public.training_sessions from anon;
revoke insert, update on public.training_sessions from authenticated;
grant insert (id, team_id, event_id, title, data, shared) on public.training_sessions to authenticated;
grant update (event_id, title, data, shared) on public.training_sessions to authenticated;

create or replace function public.training_sessions_touch() returns trigger
language plpgsql set search_path = public as $$ begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
revoke execute on function public.training_sessions_touch() from anon, public, authenticated;
create or replace trigger training_sessions_touch before update on public.training_sessions
  for each row execute function public.training_sessions_touch();
