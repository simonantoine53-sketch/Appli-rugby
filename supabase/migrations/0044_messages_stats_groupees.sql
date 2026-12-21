-- Messages → onglet « Envoyés » : les chiffres (lus, confirmés, réponses) de tous les messages en une seule requête,
-- au lieu d'une requête par message. Mêmes règles que message_stats : seulement les messages que l'on gère.

create or replace function public.message_stats_many(p_messages uuid[]) returns table (message_id uuid, total int, read int, acked int, replies int)
language sql stable security definer set search_path = public as $$
  with mine as (select m.id from unnest(p_messages[1:200]) m(id) where public.message_manager(m.id))
  select r.message_id, count(*)::int, count(r.read_at)::int, count(r.ack_at)::int,
         (select count(*)::int from message_replies x join message_recipients y on y.message_id = x.message_id and y.user_id = x.thread_user
           where x.message_id = r.message_id)
  from message_recipients r join mine on mine.id = r.message_id
  group by r.message_id $$;
revoke execute on function public.message_stats_many(uuid[]) from public, anon;
grant execute on function public.message_stats_many(uuid[]) to authenticated;
