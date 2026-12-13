-- =====================================================================
-- Nowa definicja presji i rozluźnienia (zależna wyłącznie od różnicy punktów).
-- Uruchom PO schema.sql, 002, 003 i 004. Można uruchamiać wielokrotnie, nie traci danych.
--
--   presja       = przeciwnik ma co najmniej 3 punkty więcej niż my  (rywal - my >= 3)
--   rozluźnienie = my mamy co najmniej 3 punkty więcej niż przeciwnik (my - rywal >= 3)
--   neutralnie   = wszystko pomiędzy (różnica do 2 punktów w obie strony)
--
-- Liczy się wynik w chwili PRZED wymianą, bez względu na numer seta i liczbę punktów.
-- Definicję zmienisz w jednym miejscu (score_situation), dane w bazie zostają bez zmian,
-- bo zapisujemy surowy wynik każdej wymiany, a nie gotową etykietę.
-- =====================================================================

create or replace function score_situation(p_us int, p_them int)
returns text
language sql
immutable
as $$
  select case
    when p_them - p_us >= 3 then 'pressure'
    when p_us - p_them >= 3 then 'relaxed'
    else 'neutral'
  end
$$;

-- is_pressure zostaje (używają jej starsze widoki i zapytania), teraz z nową definicją;
-- argumenty set i best_of są ignorowane.
create or replace function is_pressure(p_set int, p_best_of int, p_us int, p_them int)
returns boolean
language sql
immutable
as $$
  select score_situation(p_us, p_them) = 'pressure'
$$;

create or replace function is_relaxed(p_us int, p_them int)
returns boolean
language sql
immutable
as $$
  select score_situation(p_us, p_them) = 'relaxed'
$$;

grant execute on function score_situation(int, int) to anon, authenticated;
grant execute on function is_pressure(int, int, int, int) to anon, authenticated;
grant execute on function is_relaxed(int, int) to anon, authenticated;

-- Akcje z kontekstem: kolumna pressure (bool) liczy się po nowemu, dochodzi situation (pressure / neutral / relaxed)
create or replace view action_facts with (security_invoker = true) as
select
  a.id as action_id,
  a.player_id,
  p.name as player_name,
  a.type,
  a.rating,
  a.result,
  r.match_id,
  r.set_number,
  r.score_us,
  r.score_them,
  r.we_serve,
  case a.player_id
    when r.pos1 then 1 when r.pos2 then 2 when r.pos3 then 3
    when r.pos4 then 4 when r.pos5 then 5 when r.pos6 then 6
  end as court_pos,
  is_pressure(r.set_number, m.best_of, r.score_us, r.score_them) as pressure,
  coalesce(r.roles ->> (a.player_id::text), p.role) as role_played,
  score_situation(r.score_us, r.score_them) as situation
from actions a
join rallies r on r.id = a.rally_id
join matches m on m.id = r.match_id
join players p on p.id = a.player_id;

-- Widoki oparte na starym podziale (presja tak/nie) przebudowujemy na trzy sytuacje.
drop view if exists player_stats;
drop view if exists stat_counts;

create view stat_counts with (security_invoker = true) as
select
  player_id,
  match_id,
  situation,
  count(*) filter (where type = 'serve')                          as serve_n,
  count(*) filter (where type = 'serve' and rating = 3)           as serve_ace,
  count(*) filter (where type = 'serve' and rating = 0)           as serve_err,
  coalesce(sum(rating) filter (where type = 'serve'), 0)          as serve_sum,
  count(*) filter (where type = 'receive')                        as rec_n,
  count(*) filter (where type = 'receive' and rating = 3)         as rec_perfect,
  count(*) filter (where type = 'receive' and rating = 0)         as rec_err,
  coalesce(sum(rating) filter (where type = 'receive'), 0)        as rec_sum,
  count(*) filter (where type = 'set')                            as set_n,
  count(*) filter (where type = 'set' and rating = 0)             as set_err,
  coalesce(sum(rating) filter (where type = 'set'), 0)            as set_sum,
  count(*) filter (where type = 'attack')                         as att_n,
  count(*) filter (where type = 'attack' and result = 'kill')     as att_kill,
  count(*) filter (where type = 'attack' and result = 'error')    as att_err,
  count(*) filter (where type = 'attack' and result = 'blocked')  as att_blocked,
  count(*) filter (where type = 'block' and result = 'kill')      as blk_kill,
  count(*) filter (where type = 'block' and result = 'touch')     as blk_touch,
  count(*) filter (where type = 'block' and result = 'error')     as blk_err,
  count(*) filter (where type = 'dig')                            as dig_n,
  coalesce(sum(rating) filter (where type = 'dig'), 0)            as dig_sum
from action_facts
group by player_id, match_id, situation;

-- Gotowe statystyki zawodników. Kolumna scope mówi, jak to czytać:
--   scope = 'overall'   -> cały sezon (match_id i situation puste)
--   scope = 'situation' -> osobny wiersz dla każdej sytuacji: 'pressure', 'neutral', 'relaxed'
--   scope = 'match'     -> osobny wiersz dla każdego meczu
create view player_stats with (security_invoker = true) as
with agg as (
  select
    player_id, match_id, situation,
    case
      when grouping(match_id) = 0 then 'match'
      when grouping(situation) = 0 then 'situation'
      else 'overall'
    end as scope,
    sum(serve_n) as serve_n, sum(serve_ace) as serve_ace, sum(serve_err) as serve_err,
    sum(serve_sum) as serve_sum,
    sum(rec_n) as rec_n, sum(rec_perfect) as rec_perfect, sum(rec_err) as rec_err,
    sum(rec_sum) as rec_sum,
    sum(set_n) as set_n, sum(set_err) as set_err, sum(set_sum) as set_sum,
    sum(att_n) as att_n, sum(att_kill) as att_kill, sum(att_err) as att_err,
    sum(att_blocked) as att_blocked,
    sum(blk_kill) as blk_kill, sum(blk_touch) as blk_touch, sum(blk_err) as blk_err,
    sum(dig_n) as dig_n, sum(dig_sum) as dig_sum
  from stat_counts
  group by grouping sets ((player_id), (player_id, situation), (player_id, match_id))
)
select
  p.name as player_name,
  g.player_id, g.scope, g.match_id, g.situation,
  g.serve_n, g.serve_ace, g.serve_err,
  round(g.serve_sum::numeric / nullif(g.serve_n, 0), 2)               as serve_avg,
  g.rec_n,
  round(g.rec_sum::numeric / nullif(g.rec_n, 0), 2)                   as rec_avg,
  round(100.0 * g.rec_perfect / nullif(g.rec_n, 0), 1)                as rec_perfect_pct,
  g.rec_err,
  g.set_n,
  round(g.set_sum::numeric / nullif(g.set_n, 0), 2)                   as set_avg,
  g.set_err,
  g.att_n, g.att_kill, g.att_err, g.att_blocked,
  round(100.0 * g.att_kill / nullif(g.att_n, 0), 1)                   as att_kill_pct,
  round(100.0 * (g.att_kill - g.att_err - g.att_blocked)
        / nullif(g.att_n, 0), 1)                                       as att_efficiency,
  g.blk_kill, g.blk_touch, g.blk_err,
  g.dig_n,
  round(g.dig_sum::numeric / nullif(g.dig_n, 0), 2)                   as dig_avg
from agg g
join players p on p.id = g.player_id;

grant select on action_facts, stat_counts, player_stats to anon, authenticated;
