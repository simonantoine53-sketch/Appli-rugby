-- Covoiturage pour les déplacements : un membre propose des places dans sa voiture pour un événement, les autres en prennent une.
-- Données : lieu et heure de départ, nombre de places, précision libre. Visibles par l'équipe seulement.
-- Pas dans les équipes jeunes pour l'instant : la règle pour un mineur transporté par l'adulte d'une autre famille reste à décider.
-- Conservation : effacées avec l'événement, et 30 jours après sa date (purge quotidienne).

create table if not exists public.event_rides (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.team_events(id) on delete cascade,
  driver_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  driver_name text not null default '',   -- posé par le serveur : un parent conducteur n'est pas toujours visible des autres membres
  seats smallint not null check (seats between 1 and 8),
  from_place text not null check (char_length(from_place) between 1 and 80),
  leaves_at time,
  note text check (char_length(note) <= 140),
  created_at timestamptz not null default now(),
  unique (event_id, driver_id)
);
create table if not exists public.ride_passengers (
  ride_id uuid not null references public.event_rides(id) on delete cascade,
  event_id uuid not null references public.team_events(id) on delete cascade,   -- posé par le serveur
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (ride_id, user_id),
  unique (event_id, user_id)   -- une seule voiture par personne et par déplacement
);
create index if not exists ride_passengers_user_idx on public.ride_passengers (user_id);
create index if not exists event_rides_driver_idx on public.event_rides (driver_id);
alter table public.event_rides enable row level security;
alter table public.ride_passengers enable row level security;

create or replace function public.ride_event(p_ride uuid) returns uuid
language sql stable security definer set search_path = public as $$ select event_id from event_rides where id = p_ride $$;
create or replace function public.ride_driver(p_ride uuid) returns uuid
language sql stable security definer set search_path = public as $$ select driver_id from event_rides where id = p_ride $$;
revoke execute on function public.ride_event(uuid), public.ride_driver(uuid) from anon, public;
grant execute on function public.ride_event(uuid), public.ride_driver(uuid) to authenticated;

-- Le conducteur, c'est toujours la personne connectée (jamais un jeune géré par un parent)
create policy rides_select on public.event_rides for select to authenticated using (public.is_member(public.event_team(event_id)));
create policy rides_insert on public.event_rides for insert to authenticated
  with check (driver_id = auth.uid() and public.is_member(public.event_team(event_id))
    and not exists (select 1 from public.teams t where t.id = public.event_team(event_id) and t.youth));
create policy rides_update on public.event_rides for update to authenticated using (driver_id = auth.uid()) with check (driver_id = auth.uid());
create policy rides_delete on public.event_rides for delete to authenticated using (driver_id = auth.uid() or public.is_staff(public.event_team(event_id)));

create policy passengers_select on public.ride_passengers for select to authenticated using (public.is_member(public.event_team(event_id)));
-- Je prends une place pour moi ou pour un de mes jeunes, membre de l'équipe
create policy passengers_insert on public.ride_passengers for insert to authenticated
  with check (public.is_me(user_id) and exists (
    select 1 from public.team_members m where m.team_id = public.event_team(public.ride_event(ride_id)) and m.user_id = ride_passengers.user_id and m.status = 'active'));
-- Je libère ma place ; le conducteur (ou le staff) peut aussi retirer quelqu'un
create policy passengers_delete on public.ride_passengers for delete to authenticated
  using (public.is_me(user_id) or public.ride_driver(ride_id) = auth.uid() or public.is_staff(public.event_team(event_id)));

revoke all on public.event_rides, public.ride_passengers from anon;
revoke insert, update on public.event_rides, public.ride_passengers from authenticated;
grant insert (event_id, seats, from_place, leaves_at, note) on public.event_rides to authenticated;
grant update (seats, from_place, leaves_at, note) on public.event_rides to authenticated;
grant insert (ride_id, user_id) on public.ride_passengers to authenticated;

create or replace function public.guard_ride() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    select display_name into new.driver_name from profiles where id = new.driver_id;
    new.driver_name := coalesce(new.driver_name, 'Membre');
    -- Je conduis : je libère la place que j'avais prise dans une autre voiture
    delete from ride_passengers where event_id = new.event_id and user_id = new.driver_id;
  elsif new.seats < (select count(*) from ride_passengers where ride_id = new.id) then
    raise exception 'Il y a déjà plus de passagers que de places : retire d''abord un passager';
  end if;
  return new;
end $$;
create or replace trigger event_rides_guard before insert or update on public.event_rides for each row execute function public.guard_ride();

create or replace function public.guard_passenger() returns trigger
language plpgsql security definer set search_path = public as $$
declare r event_rides;
begin
  select * into r from event_rides where id = new.ride_id for update;   -- verrou : deux personnes ne prennent pas la dernière place
  if r.id is null then raise exception 'Cette voiture n''est plus proposée'; end if;
  if r.driver_id = new.user_id then raise exception 'Tu conduis déjà cette voiture'; end if;
  if (select count(*) from ride_passengers where ride_id = r.id) >= r.seats then raise exception 'Cette voiture est complète'; end if;
  new.event_id := r.event_id;
  return new;
end $$;
create or replace trigger ride_passengers_guard before insert on public.ride_passengers for each row execute function public.guard_passenger();
revoke execute on function public.guard_ride(), public.guard_passenger() from anon, public, authenticated;

create or replace function public.purge_old_rides() returns void
language sql security definer set search_path = public as $$
  delete from event_rides r using team_events e where e.id = r.event_id and e.starts_at < now() - interval '30 days' $$;
revoke execute on function public.purge_old_rides() from anon, public, authenticated;
select cron.schedule('purge-covoiturage', '41 3 * * *', 'select public.purge_old_rides()');
