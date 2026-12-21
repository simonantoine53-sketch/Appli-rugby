-- Ouverture de l'appli : profil, jeunes, équipes, clubs (et, pour le bureau, les équipes du club) en un seul aller-retour,
-- au lieu de 3 à 4 requêtes enchaînées. Fonction « security invoker » : elle lit avec les droits de la personne connectée,
-- donc exactement les mêmes règles d'accès (RLS) que les requêtes qu'elle remplace.

create or replace function public.my_start() returns json
language plpgsql stable security invoker set search_path = public as $f$
declare me uuid := auth.uid(); ids uuid[]; out json;
begin
  if me is null then return null; end if;
  ids := array[me] || coalesce((select array_agg(id) from profiles where guardian_id = me), '{}');
  select json_build_object(
    'profile', (select row_to_json(p) from profiles p where p.id = me),
    'kids', (select coalesce(json_agg(p order by p.created_at), '[]'::json) from profiles p where p.guardian_id = me),
    'members', (select coalesce(json_agg(json_build_object('user_id', m.user_id, 'role', m.role, 'status', m.status, 'plays', m.plays,
        'teams', (select json_build_object('id', t.id, 'name', t.name, 'join_code', t.join_code, 'created_by', t.created_by,
                    'share_default', t.share_default, 'club_id', t.club_id, 'youth', t.youth) from teams t where t.id = m.team_id))), '[]'::json)
      from team_members m where m.user_id = any(ids)),
    'clubs', (select coalesce(json_agg(json_build_object('user_id', c.user_id, 'role', c.role, 'title', c.title,
        'clubs', (select json_build_object('id', k.id, 'name', k.name, 'short_name', k.short_name, 'join_code', k.join_code,
                    'season_start', k.season_start, 'settings', k.settings) from clubs k where k.id = c.club_id))), '[]'::json)
      from club_members c where c.user_id = any(ids)),
    'club_teams', (select coalesce(json_agg(json_build_object('id', t.id, 'name', t.name, 'join_code', t.join_code, 'created_by', t.created_by,
        'share_default', t.share_default, 'club_id', t.club_id, 'youth', t.youth)), '[]'::json)
      from teams t where t.club_id in (select club_id from club_members where user_id = me and role = 'responsable'))
  ) into out;
  return out;
end $f$;
revoke execute on function public.my_start() from public, anon;
grant execute on function public.my_start() to authenticated;
