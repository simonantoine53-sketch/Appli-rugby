-- Vidéos (clips Veo, YouTube, Drive…) : un lien sur un match et sur une stratégie. Rien n'est stocké chez nous,
-- la vidéo reste chez son hébergeur. Les règles d'accès existantes s'appliquent (staff pour un match, auteur ou coach pour une stratégie).
alter table public.team_events add column if not exists video_url text
  check (video_url is null or (video_url ~ '^https://' and length(video_url) <= 500));
alter table public.drawings add column if not exists video_url text
  check (video_url is null or (video_url ~ '^https://' and length(video_url) <= 500));
