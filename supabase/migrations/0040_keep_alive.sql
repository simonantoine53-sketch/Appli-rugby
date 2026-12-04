-- Appel minimal pour garder la base active (tâche GitHub « Garder Supabase actif », tous les 3 jours).
-- Ne lit aucune donnée : aucune table, donc pas de règle d'accès (RLS) à ajouter.
create or replace function public.keep_alive() returns boolean
language sql stable set search_path = public as $$ select true $$;
revoke execute on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
