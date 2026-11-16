-- Profession d'un joueur (facultative) : dans les infos privées, visible seulement par la personne et le staff
-- (coachs, bureau) de ses équipes, pour s'arranger avec les horaires de travail.
alter table public.profile_private add column if not exists job text check (job is null or length(job) <= 80);
