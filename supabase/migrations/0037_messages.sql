-- Messages du bureau et des coachs : communication descendante (le club informe ses membres), avec suivi de lecture,
-- « Bien reçu » et réponses privées. Pas une discussion de groupe.
--  - Bureau du club : au nom du club ou à son nom, à tout le club, à des équipes et/ou à des publics (cumulables).
--  - Staff d'une équipe : à toute son équipe ou à des joueurs choisis.
--  - Destinataires calculés à l'envoi (liste figée) ; un jeune géré par un parent : c'est le parent qui reçoit ;
--    un message à une équipe de jeunes part aussi aux parents liés.
--  - Réponse : un fil privé par destinataire, lu par son auteur, l'expéditeur, le staff de l'équipe (message de coach)
--    et le parent d'un jeune. Seuls le bureau et les coachs de son équipe peuvent écrire à un jeune.
--  - Conservation : 12 mois (purge_old_data).

-- Compte jeune : géré par un parent, moins de 18 ans d'après sa date de naissance, ou joueur d'une équipe de jeunes
create or replace function public.is_minor(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = u and guardian_id is not null)
      or exists (select 1 from profile_private where user_id = u and birth_date > (current_date - interval '18 years'))
      or exists (select 1 from team_members m join teams t on t.id = m.team_id
                 where m.user_id = u and m.status = 'active' and t.youth and m.role = 'player') $$;
revoke execute on function public.is_minor(uuid) from public, anon;
grant execute on function public.is_minor(uuid) to authenticated;

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  team_id uuid references public.teams(id) on delete cascade,             -- message d'un coach (sinon : message du bureau)
  sender_id uuid references public.profiles(id) on delete set null,
  as_club boolean not null default false,                                  -- bureau : « au nom du club »
  title text not null check (length(trim(title)) between 1 and 120),
  body text not null default '' check (length(body) <= 5000),
  attachment_path text check (attachment_path is null or length(attachment_path) <= 300),
  attachment_name text check (attachment_name is null or length(attachment_name) <= 200),
  attachment_type text check (attachment_type is null or attachment_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  pinned boolean not null default false,
  expires_at timestamptz,
  require_ack boolean not null default false,
  allow_replies boolean not null default true,
  target jsonb not null default '{}'::jsonb check (pg_column_size(target) < 20000),   -- ciblage choisi (affichage, modification)
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists messages_club_idx on public.messages (club_id, created_at desc);
create index if not exists messages_team_idx on public.messages (team_id, created_at desc) where team_id is not null;
create index if not exists messages_sender_idx on public.messages (sender_id, created_at desc);

create table if not exists public.message_recipients (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  for_kid uuid references public.profiles(id) on delete set null,         -- le parent reçoit pour ce jeune
  read_at timestamptz,
  ack_at timestamptz,
  primary key (message_id, user_id)
);
create index if not exists message_recipients_user_idx on public.message_recipients (user_id, message_id);

create table if not exists public.message_replies (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  thread_user uuid not null references public.profiles(id) on delete cascade,   -- le destinataire dont c'est le fil
  author_id uuid references public.profiles(id) on delete set null,
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists message_replies_msg_idx on public.message_replies (message_id, thread_user, created_at);
create index if not exists message_replies_thread_idx on public.message_replies (thread_user, created_at desc);

-- Staff réellement inscrit dans l'équipe (coach, admin), sans le bureau du club : il lit les réponses aux messages de coach
create or replace function public.is_team_staff(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from team_members where team_id = t and user_id = auth.uid() and status = 'active' and role in ('coach', 'admin')) $$;
revoke execute on function public.is_team_staff(uuid) from public, anon;
grant execute on function public.is_team_staff(uuid) to authenticated;

-- Peut gérer le message : l'expéditeur, le staff de l'équipe (message de coach), le bureau du club
create or replace function public.message_manager(p_message uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from messages m where m.id = p_message and auth.uid() is not null and (
    m.sender_id = auth.uid() or (m.team_id is not null and public.is_staff(m.team_id)) or public.is_club_admin(m.club_id))) $$;
-- Peut lire le message : un destinataire, ou quelqu'un qui le gère
create or replace function public.message_reader(p_message uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.message_manager(p_message)
      or exists (select 1 from message_recipients r where r.message_id = p_message and r.user_id = auth.uid()) $$;
-- Peut lire un fil de réponses : le destinataire du fil, son parent, l'expéditeur, le staff de l'équipe (message de coach).
-- Le bureau ne lit pas les réponses aux messages des autres (seulement s'il en est l'expéditeur).
create or replace function public.message_thread_reader(p_message uuid, p_thread uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    p_thread = auth.uid()
    or exists (select 1 from profiles k where k.id = p_thread and k.guardian_id = auth.uid())
    or exists (select 1 from message_recipients r where r.message_id = p_message and r.user_id = auth.uid() and r.for_kid = p_thread)
    or exists (select 1 from messages m where m.id = p_message and (m.sender_id = auth.uid() or (m.team_id is not null and public.is_team_staff(m.team_id))))) $$;
revoke execute on function public.message_manager(uuid), public.message_reader(uuid), public.message_thread_reader(uuid, uuid) from public, anon;
grant execute on function public.message_manager(uuid), public.message_reader(uuid), public.message_thread_reader(uuid, uuid) to authenticated;

alter table public.messages enable row level security;
alter table public.message_recipients enable row level security;
alter table public.message_replies enable row level security;
create policy messages_select on public.messages for select to authenticated using (public.message_reader(id));
-- Modifier : l'expéditeur seulement (titre, texte, options) ; supprimer : l'expéditeur ou le bureau du club. L'envoi passe par send_message().
create policy messages_update on public.messages for update to authenticated using (sender_id = auth.uid()) with check (sender_id = auth.uid());
create policy messages_delete on public.messages for delete to authenticated using (sender_id = auth.uid() or public.is_club_admin(club_id));
create policy recipients_select on public.message_recipients for select to authenticated using (user_id = auth.uid() or public.message_manager(message_id));
create policy replies_select on public.message_replies for select to authenticated using (public.message_thread_reader(message_id, thread_user));
create policy replies_delete on public.message_replies for delete to authenticated using (author_id = auth.uid());
-- Écritures des lectures et réponses : par les fonctions ci-dessous seulement.

-- Colonnes que l'expéditeur peut modifier
revoke update on public.messages from authenticated;
grant update (title, body, pinned, expires_at, require_ack, allow_replies, edited_at) on public.messages to authenticated;

/** Envoi. p_team null : message du bureau (p_teams : équipes, p_publics : publics, vides = tout le club) ;
    p_team : message du staff de l'équipe (p_members : joueurs choisis, vide = toute l'équipe). */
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

  -- Personnes visées (avant le passage aux parents)
  create temporary table if not exists _targets (user_id uuid primary key) on commit drop;
  truncate _targets;
  if p_team is not null then
    insert into _targets
      select m.user_id from team_members m where m.team_id = p_team and m.status = 'active'
        and (coalesce(cardinality(p_members), 0) = 0 or m.user_id = any(p_members))
      on conflict do nothing;
  else
    -- Membres des équipes choisies (ou de toutes les équipes du club), selon les publics choisis
    insert into _targets
      select m.user_id from team_members m join teams t on t.id = m.team_id
      where t.club_id = p_club and m.status = 'active'
        and (coalesce(cardinality(p_teams), 0) = 0 or t.id = any(p_teams))
        and (coalesce(cardinality(p_publics), 0) = 0
             or ('staff' = any(p_publics) and m.role in ('coach', 'admin'))
             or ('joueurs' = any(p_publics) and (m.role = 'player' or m.plays)))
      on conflict do nothing;
    -- Le bureau (tout le club, ou public « bureau »)
    if coalesce(cardinality(p_publics), 0) = 0 and coalesce(cardinality(p_teams), 0) = 0 or 'bureau' = any(coalesce(p_publics, '{}')) then
      insert into _targets select cm.user_id from club_members cm where cm.club_id = p_club and cm.role = 'responsable' on conflict do nothing;
    end if;
    -- Membres du club sans équipe (tout le club seulement)
    if coalesce(cardinality(p_publics), 0) = 0 and coalesce(cardinality(p_teams), 0) = 0 then
      insert into _targets select cm.user_id from club_members cm where cm.club_id = p_club on conflict do nothing;
    end if;
    -- Parents : des jeunes des équipes choisies (ou du club)
    if 'parents' = any(coalesce(p_publics, '{}')) then
      insert into _targets
        select k.guardian_id from team_members m join teams t on t.id = m.team_id join profiles k on k.id = m.user_id
        where t.club_id = p_club and m.status = 'active' and k.guardian_id is not null
          and (coalesce(cardinality(p_teams), 0) = 0 or t.id = any(p_teams))
        on conflict do nothing;
    end if;
  end if;

  -- Destinataires : un jeune géré par un parent → le parent ; les autres reçoivent eux-mêmes
  insert into message_recipients (message_id, user_id, for_kid)
    select mid, coalesce(p.guardian_id, t.user_id), case when p.guardian_id is not null then t.user_id end
    from _targets t join profiles p on p.id = t.user_id
    where coalesce(p.guardian_id, t.user_id) <> me
    on conflict (message_id, user_id) do nothing;
  -- Équipe de jeunes : les parents liés reçoivent aussi le message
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
revoke execute on function public.send_message(uuid, uuid, boolean, text, text, uuid[], text[], uuid[], boolean, timestamptz, boolean, boolean, text, text, text) from public, anon;
grant execute on function public.send_message(uuid, uuid, boolean, text, text, uuid[], text[], uuid[], boolean, timestamptz, boolean, boolean, text, text, text) to authenticated;

-- Lu / Bien reçu (par le destinataire, ou le parent d'un jeune)
create or replace function public.mark_message_read(p_message uuid) returns void
language sql security definer set search_path = public as $$
  update message_recipients set read_at = coalesce(read_at, now()) where message_id = p_message and user_id = auth.uid() $$;
create or replace function public.ack_message(p_message uuid) returns void
language sql security definer set search_path = public as $$
  update message_recipients set read_at = coalesce(read_at, now()), ack_at = coalesce(ack_at, now())
  where message_id = p_message and user_id = auth.uid() and exists (select 1 from messages m where m.id = p_message and m.require_ack) $$;
revoke execute on function public.mark_message_read(uuid), public.ack_message(uuid) from public, anon;
grant execute on function public.mark_message_read(uuid), public.ack_message(uuid) to authenticated;

/** Réponse dans un fil. Un destinataire répond dans son propre fil (si les réponses sont autorisées) ;
    l'expéditeur ou le staff de l'équipe répond dans le fil d'un destinataire. */
create or replace function public.reply_message(p_message uuid, p_thread uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m messages; rid uuid;
begin
  select * into m from messages where id = p_message;
  if m.id is null or me is null then raise exception 'Message introuvable'; end if;
  if not exists (select 1 from message_recipients r where r.message_id = p_message and r.user_id = p_thread) then raise exception 'Fil introuvable'; end if;
  if p_thread = me then
    if not m.allow_replies then raise exception 'Les réponses sont désactivées pour ce message'; end if;
  elsif not (m.sender_id = me or (m.team_id is not null and public.is_team_staff(m.team_id))) then
    raise exception 'Action non autorisée';
  end if;
  insert into message_replies (message_id, thread_user, author_id, body) values (p_message, p_thread, me, trim(p_body)) returning id into rid;
  return rid;
end $$;
revoke execute on function public.reply_message(uuid, uuid, text) from public, anon;
grant execute on function public.reply_message(uuid, uuid, text) to authenticated;

-- Lectures et confirmations, pour qui gère le message
create or replace function public.message_stats(p_message uuid) returns table (user_id uuid, display_name text, for_kid uuid, kid_name text, read_at timestamptz, ack_at timestamptz, replies int)
language sql stable security definer set search_path = public as $$
  select r.user_id, coalesce(p.display_name, 'Membre'), r.for_kid, k.display_name, r.read_at, r.ack_at,
         (select count(*)::int from message_replies x where x.message_id = r.message_id and x.thread_user = r.user_id)
  from message_recipients r left join profiles p on p.id = r.user_id left join profiles k on k.id = r.for_kid
  where r.message_id = p_message and public.message_manager(p_message)
  order by p.display_name $$;
revoke execute on function public.message_stats(uuid) from public, anon;
grant execute on function public.message_stats(uuid) to authenticated;

-- Pièces jointes : espace privé, 5 Mo, images et PDF ; on dépose dans son dossier (son identifiant), on lit si on peut lire le message
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-files', 'message-files', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types, public = false;
create policy message_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'message-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy message_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'message-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy message_files_select on storage.objects for select to authenticated
  using (bucket_id = 'message-files' and ((storage.foldername(name))[1] = auth.uid()::text
         or exists (select 1 from public.messages m where m.attachment_path = name and public.message_reader(m.id))));

-- Préférence : notifications des messages (activées par défaut)
alter table public.profile_private add column if not exists messages_off boolean not null default false;

-- Conservation : messages, lectures et réponses supprimés 12 mois après l'envoi (ajout à la purge quotidienne)
create or replace function public.purge_old_messages() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from messages where created_at < now() - interval '12 months';
  -- Fichiers des messages supprimés ou trop anciens
  begin
    delete from storage.objects o where o.bucket_id = 'message-files'
      and (o.created_at < now() - interval '12 months' or not exists (select 1 from messages m where m.attachment_path = o.name) and o.created_at < now() - interval '1 day');
  exception when others then null;   -- si la suppression directe est refusée, les fichiers restent (privés, illisibles sans message)
  end;
end $$;
revoke execute on function public.purge_old_messages() from public, anon, authenticated;
select cron.schedule('purge-messages', '37 3 * * *', 'select public.purge_old_messages()');
