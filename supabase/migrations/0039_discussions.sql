-- Discussions entre joueurs (adultes) : conversations directes ou de groupe, à l'intérieur d'un club.
-- - Activées club par club par le bureau (clubs.settings.chat, désactivé par défaut).
-- - Réservées aux adultes : case « J'ai 18 ans ou plus » à la première utilisation ; refusé pour un compte détecté mineur (is_minor).
-- - Seuls les participants lisent (ni le staff, ni le bureau). Un message signalé est masqué tout de suite pour tous :
--   son texte part dans le signalement (avec le contexte) ; le bureau du club ou le back-office le supprime ou le rétablit.
-- - Blocage : plus de nouvelle conversation entre les deux, plus d'envoi dans leur conversation directe ; leurs messages sont cachés dans les groupes.
-- - Conservation : une conversation est effacée 12 mois après son dernier message.

alter table public.profile_private add column if not exists chat_adult_at timestamptz;   -- « J'ai 18 ans ou plus », confirmé le

create or replace function public.chat_enabled(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (settings ->> 'chat')::boolean from clubs where id = c), false) $$;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  is_group boolean not null default false,
  title text check (title is null or length(trim(title)) between 1 and 60),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index if not exists conversations_club_idx on public.conversations (club_id);
create index if not exists conversations_last_idx on public.conversations (last_message_at);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  muted boolean not null default false,
  active_until timestamptz,          -- conversation ouverte à l'écran jusqu'à (pas de notification pendant ce temps)
  left_at timestamptz,
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members (user_id);

create table if not exists public.conversation_messages (
  id uuid primary key default gen_random_uuid(),   -- fourni par l'appli : un envoi hors connexion rejoué n'est pas doublé
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  body text not null default '' check (length(body) <= 4000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  hidden_at timestamptz            -- masqué après signalement
);
create index if not exists conversation_messages_conv_idx on public.conversation_messages (conversation_id, created_at);
create index if not exists conversation_messages_author_idx on public.conversation_messages (author_id);

create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_idx on public.user_blocks (blocked_id);

create table if not exists public.conversation_reports (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.conversation_messages(id) on delete set null,
  reporter_id uuid references public.profiles(id) on delete set null,
  author_id uuid references public.profiles(id) on delete set null,
  reason text check (reason is null or length(reason) <= 300),
  original_body text not null default '',
  context jsonb not null default '[]',   -- les messages juste avant (auteur, texte, heure)
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution text check (resolution in ('deleted', 'restored')),
  resolved_by uuid references public.profiles(id) on delete set null
);
create index if not exists conversation_reports_club_idx on public.conversation_reports (club_id, resolved_at);
create index if not exists conversation_reports_message_idx on public.conversation_reports (message_id);

-- Je participe (toujours dans la conversation)
create or replace function public.is_conv_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversation_members where conversation_id = c and user_id = auth.uid() and left_at is null) $$;
create or replace function public.chat_blocked(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_blocks where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)) $$;
-- Adulte du club (pas un jeune géré, pas détecté mineur)
create or replace function public.chat_adult_in_club(u uuid, c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not public.is_minor(u) and (
    exists (select 1 from club_members where club_id = c and user_id = u)
    or exists (select 1 from team_members m join teams t on t.id = m.team_id where t.club_id = c and m.user_id = u and m.status = 'active')) $$;

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.user_blocks enable row level security;
alter table public.conversation_reports enable row level security;

drop policy if exists conv_select on public.conversations;
create policy conv_select on public.conversations for select to authenticated using (public.is_conv_member(id));
drop policy if exists convm_select on public.conversation_members;
create policy convm_select on public.conversation_members for select to authenticated
  using (user_id = auth.uid() or public.is_conv_member(conversation_id));
drop policy if exists convm_update on public.conversation_members;
create policy convm_update on public.conversation_members for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke update on public.conversation_members from authenticated;
grant update (last_read_at, muted, active_until) on public.conversation_members to authenticated;
drop policy if exists convmsg_select on public.conversation_messages;
create policy convmsg_select on public.conversation_messages for select to authenticated using (public.is_conv_member(conversation_id));
drop policy if exists blocks_select on public.user_blocks;
create policy blocks_select on public.user_blocks for select to authenticated using (blocker_id = auth.uid());
drop policy if exists blocks_delete on public.user_blocks;
create policy blocks_delete on public.user_blocks for delete to authenticated using (blocker_id = auth.uid());
drop policy if exists reports_select on public.conversation_reports;
create policy reports_select on public.conversation_reports for select to authenticated
  using (public.is_club_admin(club_id) or public.is_superadmin());
-- Écritures : seulement par les fonctions ci-dessous
revoke insert, update, delete on public.conversations, public.conversation_messages, public.conversation_reports from authenticated;
revoke insert, update on public.user_blocks from authenticated;

/** « J'ai 18 ans ou plus » : refusé pour un compte détecté mineur. */
create or replace function public.chat_confirm_adult() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connecte-toi d’abord'; end if;
  if public.is_minor(auth.uid()) then raise exception 'Les discussions sont réservées aux adultes.'; end if;
  insert into profile_private (user_id, chat_adult_at) values (auth.uid(), now())
    on conflict (user_id) do update set chat_adult_at = coalesce(profile_private.chat_adult_at, now());
  return true;
end $$;

/** Mon état pour ce club : activé, adulte confirmé, mineur. */
create or replace function public.chat_status(p_club uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'enabled', public.chat_enabled(p_club),
    'minor', public.is_minor(auth.uid()),
    'confirmed', exists (select 1 from profile_private where user_id = auth.uid() and chat_adult_at is not null),
    'in_club', public.in_club(p_club)) $$;

/** Adultes du club avec qui je peux discuter (pas moi, pas les comptes bloqués dans un sens ou l'autre). */
create or replace function public.chat_people(p_club uuid) returns table (user_id uuid, display_name text, teams text)
language sql stable security definer set search_path = public as $$
  with people as (
    select m.user_id, t.name as team from team_members m join teams t on t.id = m.team_id where t.club_id = p_club and m.status = 'active'
    union all
    select cm.user_id, null from club_members cm where cm.club_id = p_club
  )
  select x.user_id, coalesce(p.display_name, 'Membre'), string_agg(distinct x.team, ', ')
  from people x join profiles p on p.id = x.user_id
  where public.chat_enabled(p_club) and public.in_club(p_club) and not public.is_minor(auth.uid())
    and x.user_id <> auth.uid() and p.guardian_id is null and not public.is_minor(x.user_id)
    and not public.chat_blocked(auth.uid(), x.user_id)
  group by x.user_id, p.display_name
  order by p.display_name $$;

create or replace function public.chat_check_me(p_club uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connecte-toi d’abord'; end if;
  if not public.chat_enabled(p_club) then raise exception 'Les discussions ne sont pas activées dans ce club.'; end if;
  if public.is_minor(auth.uid()) then raise exception 'Les discussions sont réservées aux adultes.'; end if;
  if not exists (select 1 from profile_private where user_id = auth.uid() and chat_adult_at is not null) then raise exception 'Confirme d’abord avoir 18 ans ou plus.'; end if;
  if not public.chat_adult_in_club(auth.uid(), p_club) then raise exception 'Réservé aux membres du club.'; end if;
end $$;

/** Nouvelle conversation : une personne (conversation directe, réutilisée si elle existe) ou plusieurs (groupe). */
create or replace function public.chat_start(p_club uuid, p_members uuid[], p_title text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); others uuid[]; cid uuid; u uuid;
begin
  perform public.chat_check_me(p_club);
  select array_agg(distinct x) into others from unnest(p_members) x where x <> me;
  if coalesce(cardinality(others), 0) = 0 then raise exception 'Choisis au moins une personne.'; end if;
  if cardinality(others) > 50 then raise exception 'Un groupe compte 50 personnes au plus.'; end if;
  foreach u in array others loop
    if not public.chat_adult_in_club(u, p_club) or exists (select 1 from profiles where id = u and guardian_id is not null) then raise exception 'Une des personnes choisies ne peut pas recevoir de discussion.'; end if;
    if public.chat_blocked(me, u) then raise exception 'Impossible d’écrire à une personne bloquée.'; end if;
  end loop;
  if cardinality(others) = 1 then
    select c.id into cid from conversations c
      join conversation_members a on a.conversation_id = c.id and a.user_id = me
      join conversation_members b on b.conversation_id = c.id and b.user_id = others[1]
      where c.club_id = p_club and not c.is_group limit 1;
    if cid is not null then
      update conversation_members set left_at = null where conversation_id = cid and user_id = me;
      return cid;
    end if;
  end if;
  insert into conversations (club_id, is_group, title, created_by)
    values (p_club, cardinality(others) > 1, case when cardinality(others) > 1 then nullif(trim(coalesce(p_title, '')), '') end, me)
    returning id into cid;
  insert into conversation_members (conversation_id, user_id) select cid, x from unnest(others || me) x;
  return cid;
end $$;

/** Envoi (id fourni par l'appli : rejouer un envoi hors connexion ne le double pas). */
create or replace function public.chat_send(p_conv uuid, p_id uuid, p_body text) returns json
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c conversations; other uuid; r conversation_messages; mid uuid := coalesce(p_id, gen_random_uuid());
begin
  select * into c from conversations where id = p_conv;
  if c.id is null or not public.is_conv_member(p_conv) then raise exception 'Conversation introuvable.'; end if;
  perform public.chat_check_me(c.club_id);
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Message vide.'; end if;
  if not c.is_group then
    select user_id into other from conversation_members where conversation_id = p_conv and user_id <> me limit 1;
    if other is not null and public.chat_blocked(me, other) then raise exception 'Impossible d’écrire à cette personne.'; end if;
    update conversation_members set left_at = null where conversation_id = p_conv and user_id = other;   -- la conversation directe revient chez l'autre
  end if;
  insert into conversation_messages (id, conversation_id, author_id, body) values (mid, p_conv, me, trim(p_body))
    on conflict (id) do nothing;
  select * into r from conversation_messages where id = mid;
  if r.conversation_id <> p_conv or r.author_id is distinct from me then raise exception 'Envoi refusé.'; end if;
  update conversations set last_message_at = now() where id = p_conv;
  update conversation_members set last_read_at = now() where conversation_id = p_conv and user_id = me;
  return json_build_object('id', r.id, 'created_at', r.created_at);
end $$;

/** Supprimer un de mes messages (« Message supprimé » pour tous). */
create or replace function public.chat_delete(p_msg uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update conversation_messages set body = '', deleted_at = now()
    where id = p_msg and author_id = auth.uid() and deleted_at is null;
  if not found then raise exception 'Seul l’auteur peut supprimer ce message.'; end if;
end $$;

/** Quitter : la conversation disparaît de ma liste (une conversation directe revient si l'autre écrit). */
create or replace function public.chat_leave(p_conv uuid) returns void
language sql security definer set search_path = public as $$
  update conversation_members set left_at = now() where conversation_id = p_conv and user_id = auth.uid() $$;

create or replace function public.chat_block(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_user is null or p_user = auth.uid() then raise exception 'Action impossible.'; end if;
  insert into user_blocks (blocker_id, blocked_id) values (auth.uid(), p_user) on conflict do nothing;
end $$;

/** Signaler : masqué tout de suite pour tous ; le texte et le contexte (10 messages avant) partent au bureau. */
create or replace function public.chat_report(p_msg uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare m conversation_messages; c conversations; rid uuid; ctx jsonb;
begin
  select * into m from conversation_messages where id = p_msg;
  if m.id is null or not public.is_conv_member(m.conversation_id) then raise exception 'Message introuvable.'; end if;
  if m.author_id = auth.uid() then raise exception 'Tu ne peux pas signaler ton propre message.'; end if;
  if m.deleted_at is not null then raise exception 'Ce message est déjà supprimé.'; end if;
  select * into c from conversations where id = m.conversation_id;
  if m.hidden_at is not null then
    select id into rid from conversation_reports where message_id = p_msg and resolved_at is null limit 1;
    return rid;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('author', coalesce(p.display_name, 'Membre'), 'body', x.body, 'at', x.created_at) order by x.created_at), '[]')
    into ctx
    from (select * from conversation_messages where conversation_id = m.conversation_id and created_at < m.created_at and deleted_at is null and hidden_at is null
          order by created_at desc limit 10) x left join profiles p on p.id = x.author_id;
  insert into conversation_reports (club_id, conversation_id, message_id, reporter_id, author_id, reason, original_body, context)
    values (c.club_id, c.id, m.id, auth.uid(), m.author_id, nullif(trim(coalesce(p_reason, '')), ''), m.body, ctx)
    returning id into rid;
  update conversation_messages set hidden_at = now(), body = '' where id = p_msg;
  return rid;
end $$;

/** Signalements d'un club (bureau) ou de tous les clubs (back-office, p_club null). */
create or replace function public.chat_reports(p_club uuid) returns table (
  id uuid, club_id uuid, club_name text, created_at timestamptz, reason text, original_body text, context jsonb,
  reporter text, author text, resolved_at timestamptz, resolution text)
language sql stable security definer set search_path = public as $$
  select r.id, r.club_id, cl.name, r.created_at, r.reason, r.original_body, r.context,
         coalesce(rp.display_name, 'Membre'), coalesce(au.display_name, 'Membre'), r.resolved_at, r.resolution
  from conversation_reports r join clubs cl on cl.id = r.club_id
  left join profiles rp on rp.id = r.reporter_id left join profiles au on au.id = r.author_id
  where (p_club is null and public.is_superadmin()) or (p_club is not null and r.club_id = p_club and (public.is_club_admin(p_club) or public.is_superadmin()))
  order by r.resolved_at is not null, r.created_at desc
  limit 100 $$;

/** Décision du bureau ou du back-office : supprimer le message ou le rétablir. */
create or replace function public.chat_moderate(p_report uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare r conversation_reports;
begin
  select * into r from conversation_reports where id = p_report;
  if r.id is null or not (public.is_club_admin(r.club_id) or public.is_superadmin()) then raise exception 'Réservé au bureau du club.'; end if;
  if p_action not in ('deleted', 'restored') then raise exception 'Action inconnue.'; end if;
  if p_action = 'restored' then
    update conversation_messages set body = r.original_body, hidden_at = null where id = r.message_id;
  else
    update conversation_messages set body = '', deleted_at = now() where id = r.message_id;
  end if;
  update conversation_reports set resolved_at = now(), resolution = p_action, resolved_by = auth.uid(),
         original_body = case when p_action = 'deleted' then '' else original_body end
    where message_id = r.message_id and resolved_at is null;
end $$;

/** Activer / couper les discussions du club (bureau). */
create or replace function public.chat_set_enabled(p_club uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_club_admin(p_club) then raise exception 'Réservé au bureau du club.'; end if;
  update clubs set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('chat', coalesce(p_on, false)) where id = p_club;
end $$;

/** Ma liste : conversations du club, dernier message, non lus. */
create or replace function public.chat_list(p_club uuid) returns table (
  id uuid, is_group boolean, title text, members json, last_message_at timestamptz, last_body text, last_author uuid, last_state text,
  unread int, muted boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.is_group, c.title,
    (select json_agg(json_build_object('id', o.user_id, 'name', coalesce(p.display_name, 'Membre'), 'left', o.left_at is not null) order by p.display_name)
       from conversation_members o join profiles p on p.id = o.user_id where o.conversation_id = c.id and o.user_id <> auth.uid()),
    c.last_message_at, l.body, l.author_id,
    case when l.deleted_at is not null then 'deleted' when l.hidden_at is not null then 'hidden' end,
    (select count(*)::int from conversation_messages x where x.conversation_id = c.id and x.created_at > me.last_read_at
       and x.author_id is distinct from auth.uid() and x.deleted_at is null
       and not exists (select 1 from user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = x.author_id)),
    me.muted
  from conversations c join conversation_members me on me.conversation_id = c.id and me.user_id = auth.uid() and me.left_at is null
  left join lateral (select * from conversation_messages x where x.conversation_id = c.id order by x.created_at desc limit 1) l on true
  where c.club_id = p_club and public.chat_enabled(p_club)
  order by c.last_message_at desc $$;

/** Non lus, tous clubs confondus (badge de l'accueil). */
create or replace function public.chat_unread() returns int
language sql stable security definer set search_path = public as $$
  select coalesce(count(*), 0)::int from conversation_members me
  join conversations c on c.id = me.conversation_id and public.chat_enabled(c.club_id)
  join conversation_messages x on x.conversation_id = me.conversation_id and x.created_at > me.last_read_at
    and x.author_id is distinct from auth.uid() and x.deleted_at is null
  where me.user_id = auth.uid() and me.left_at is null and not me.muted
    and not exists (select 1 from user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = x.author_id) $$;

do $$ declare f text; begin
  foreach f in array array['chat_enabled(uuid)', 'is_conv_member(uuid)', 'chat_blocked(uuid, uuid)', 'chat_adult_in_club(uuid, uuid)', 'chat_confirm_adult()',
    'chat_status(uuid)', 'chat_people(uuid)', 'chat_check_me(uuid)', 'chat_start(uuid, uuid[], text)', 'chat_send(uuid, uuid, text)', 'chat_delete(uuid)',
    'chat_leave(uuid)', 'chat_block(uuid)', 'chat_report(uuid, text)', 'chat_reports(uuid)', 'chat_moderate(uuid, text)', 'chat_set_enabled(uuid, boolean)',
    'chat_list(uuid)', 'chat_unread()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Temps réel : nouveaux messages et lectures (les règles d'accès s'appliquent aussi ici)
do $$ begin
  begin alter publication supabase_realtime add table public.conversation_messages; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.conversation_members; exception when duplicate_object then null; end;
end $$;

-- Conservation : 12 mois après le dernier message ; signalements traités effacés après 12 mois
create or replace function public.purge_old_conversations() returns void
language sql security definer set search_path = public as $$
  delete from conversations where last_message_at < now() - interval '12 months';
  delete from conversation_reports where created_at < now() - interval '12 months';
$$;
revoke execute on function public.purge_old_conversations() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-conversations';
    perform cron.schedule('purge-conversations', '47 3 * * *', 'select public.purge_old_conversations()');
  end if;
end $$;

-- Modifier un de mes messages (« modifié » affiché)
alter table public.conversation_messages add column if not exists edited_at timestamptz;
create or replace function public.chat_edit(p_msg uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(p_body, ''))) = 0 or length(p_body) > 4000 then raise exception 'Message vide ou trop long.'; end if;
  update conversation_messages set body = trim(p_body), edited_at = now()
    where id = p_msg and author_id = auth.uid() and deleted_at is null and hidden_at is null and public.is_conv_member(conversation_id);
  if not found then raise exception 'Seul l’auteur peut modifier ce message.'; end if;
end $$;
revoke execute on function public.chat_edit(uuid, text) from public, anon;
grant execute on function public.chat_edit(uuid, text) to authenticated;
