-- Mesure de vitesse chez les vrais utilisateurs, sans aucun identifiant (comme le compteur d'onglets anonyme).
-- Une ligne par ouverture de l'appli : temps d'affichage (LCP), réactivité au toucher (INP), sauts de mise en page (CLS),
-- temps « agenda utilisable », avec seulement téléphone / ordinateur et appli installée ou non. Gardée 90 jours.
-- Personne ne lit la table sauf le super-admin, par la fonction admin_perf_stats.

create table if not exists public.perf_samples (
  id bigint generated always as identity primary key,
  day date not null default (now() at time zone 'Europe/Paris')::date,
  device text not null check (device in ('mobile', 'desktop')),
  installed boolean not null default false,
  lcp int check (lcp between 0 and 60000),
  inp int check (inp between 0 and 10000),
  cls numeric(6,3) check (cls between 0 and 10),
  ready int check (ready between 0 and 60000)
);
create index if not exists perf_samples_day_idx on public.perf_samples (day);
alter table public.perf_samples enable row level security;
-- aucune policy : écriture par count_perf, lecture par admin_perf_stats

create or replace function public.count_perf(p_device text, p_installed boolean, p_lcp int, p_inp int, p_cls numeric, p_ready int) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if p_device not in ('mobile', 'desktop') then return; end if;
  insert into perf_samples (device, installed, lcp, inp, cls, ready)
  values (p_device, coalesce(p_installed, false),
    case when p_lcp between 0 and 60000 then p_lcp end,
    case when p_inp between 0 and 10000 then p_inp end,
    case when p_cls between 0 and 10 then round(p_cls, 3) end,
    case when p_ready between 0 and 60000 then p_ready end);
  -- ménage : rien de plus vieux que 90 jours (de temps en temps)
  if random() < 0.02 then delete from perf_samples where day < (now() at time zone 'Europe/Paris')::date - 90; end if;
end $f$;
revoke execute on function public.count_perf(text, boolean, int, int, numeric, int) from public;
grant execute on function public.count_perf(text, boolean, int, int, numeric, int) to anon, authenticated;

-- Tableau de bord : médiane et 75e centile (le temps que vivent les 25 % les plus lents), par appareil
create or replace function public.admin_perf_stats(p_weeks int default 12) returns json
language plpgsql stable security definer set search_path = public as $f$
declare dfrom date := (now() at time zone 'Europe/Paris')::date - greatest(1, least(coalesce(p_weeks, 12), 60)) * 7; out json;
begin
  if not public.is_superadmin() then raise exception 'Réservé au super-admin'; end if;
  select coalesce(json_object_agg(device, s), '{}'::json) into out from (
    select device, json_build_object(
      'n', count(*),
      'lcp', json_build_array(percentile_cont(0.5) within group (order by lcp), percentile_cont(0.75) within group (order by lcp), count(lcp)),
      'inp', json_build_array(percentile_cont(0.5) within group (order by inp), percentile_cont(0.75) within group (order by inp), count(inp)),
      'cls', json_build_array(percentile_cont(0.5) within group (order by cls), percentile_cont(0.75) within group (order by cls), count(cls)),
      'ready', json_build_array(percentile_cont(0.5) within group (order by ready), percentile_cont(0.75) within group (order by ready), count(ready))) s
    from perf_samples where day >= dfrom group by device) x;
  return out;
end $f$;
revoke execute on function public.admin_perf_stats(int) from anon, public;
grant execute on function public.admin_perf_stats(int) to authenticated;
