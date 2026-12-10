-- =====================================================================
-- Statystyki siatkarskie - schemat dla Supabase (PostgreSQL)
-- Wklej całość w Supabase -> SQL Editor -> Run
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. TABELE
-- ---------------------------------------------------------------------

-- Zawodnicy naszej drużyny
create table players (
  id            bigint generated always as identity primary key,
  name          text not null,
  jersey_number smallint,
  role          text not null check (role in ('setter','outside','middle','opposite','libero')),
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

-- Mecze: nazwa (do odwoływania się) + data. Wynik liczy się sam z wymian.
create table matches (
  id         bigint generated always as identity primary key,
  name       text not null,                       -- np. "Przeciwnik X, liga, 12.12"
  played_on  date not null default current_date,
  best_of    smallint not null default 5 check (best_of in (3, 5)),
  created_at timestamptz not null default now()
);

-- Kto może wpisywać dane (2-4 osoby). Wpisy dodajesz ręcznie, patrz sekcja 5.
create table scouts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  note    text
);

-- Wymiana = jeden rozegrany punkt. Zapisujemy STAN MECZU PRZED wymianą
-- (wynik, set, kto zagrywa, kto stoi na boisku), dzięki czemu każda akcja
-- ma pełny kontekst (np. presja wyniku).
-- Pozycje: 1 = zagrywka, 2 = prawy atak, 3 = środek siatki, 4 = lewy atak,
--          5 = lewa obrona, 6 = środek obrony.
-- W pos1..pos6 wpisujemy osobę faktycznie stojącą na boisku (z libero i zmianami).
create table rallies (
  id            bigint generated always as identity primary key,
  match_id      bigint   not null references matches (id) on delete cascade,
  set_number    smallint not null check (set_number between 1 and 5),
  rally_number  smallint not null check (rally_number >= 1),   -- kolejna wymiana w secie
  score_us      smallint not null check (score_us   >= 0),     -- wynik PRZED wymianą
  score_them    smallint not null check (score_them >= 0),
  we_serve      boolean  not null,                             -- czy my zagrywamy
  pos1 bigint not null references players (id),
  pos2 bigint not null references players (id),
  pos3 bigint not null references players (id),
  pos4 bigint not null references players (id),
  pos5 bigint not null references players (id),
  pos6 bigint not null references players (id),
  winner        text not null check (winner in ('us','them')),
  -- attack = skończony atak, ace = as serwisowy, block = punktowy blok,
  -- error  = błąd (przy winner='us' to błąd rywala, przy 'them' nasz błąd)
  reason        text not null check (reason in ('attack','ace','block','error')),
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (match_id, set_number, rally_number)
);

-- Akcje zawodników w wymianie (kilka na wymianę: zagrywka, przyjęcie, wystawa, atak...)
--  serve / receive / set / dig : rating 0-3
--  attack : result = kill | continue | blocked | error
--  block  : result = kill | touch | error
create table actions (
  id        bigint generated always as identity primary key,
  rally_id  bigint   not null references rallies (id) on delete cascade,
  seq       smallint not null,                                 -- kolejność w wymianie
  player_id bigint   not null references players (id),
  type      text     not null check (type in ('serve','receive','set','attack','block','dig')),
  rating    smallint check (rating between 0 and 3),
  result    text check (result in ('kill','continue','blocked','error','touch')),
  unique (rally_id, seq),
  constraint action_shape check (
       (type in ('serve','receive','set','dig') and rating is not null and result is null)
    or (type = 'attack' and rating is null and result in ('kill','continue','blocked','error'))
    or (type = 'block'  and rating is null and result in ('kill','touch','error'))
  )
);

create index on rallies (match_id);
create index on actions (rally_id);
create index on actions (player_id);

-- ---------------------------------------------------------------------
-- 2. DEFINICJA "PRESJI WYNIKU" (do edycji w dowolnym momencie)
-- Domyślnie: oba zespoły mają co najmniej (cel seta - 5) punktów
-- i różnica wynosi maksymalnie 2. Cel seta: 25, a w secie decydującym 15.
-- Zmiana definicji = zmiana tej jednej funkcji, dane zostają nietknięte.
-- ---------------------------------------------------------------------
create or replace function is_pressure(p_set int, p_best_of int, p_us int, p_them int)
returns boolean
language sql
immutable
as $$
  select least(p_us, p_them) >= (case when p_set = p_best_of then 15 else 25 end) - 5
     and abs(p_us - p_them) <= 2
$$;

-- ---------------------------------------------------------------------
-- 3. BEZPIECZEŃSTWO (Row Level Security)
-- Odczyt: każdy (także bez logowania). Zapis: tylko osoby z tabeli scouts.
-- ---------------------------------------------------------------------
create or replace function is_scout()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from scouts where user_id = auth.uid())
$$;

alter table players enable row level security;
alter table matches enable row level security;
alter table rallies enable row level security;
alter table actions enable row level security;
alter table scouts  enable row level security;   -- bez polityk = niedostępna przez API

create policy "read players"  on players for select to anon, authenticated using (true);
create policy "read matches"  on matches for select to anon, authenticated using (true);
create policy "read rallies"  on rallies for select to anon, authenticated using (true);
create policy "read actions"  on actions for select to anon, authenticated using (true);

create policy "scouts write players" on players for all to authenticated
  using (is_scout()) with check (is_scout());
create policy "scouts write matches" on matches for all to authenticated
  using (is_scout()) with check (is_scout());
create policy "scouts write rallies" on rallies for all to authenticated
  using (is_scout()) with check (is_scout());
create policy "scouts write actions" on actions for all to authenticated
  using (is_scout()) with check (is_scout());

-- ---------------------------------------------------------------------
-- 4. WIDOKI ZE STATYSTYKAMI
-- ---------------------------------------------------------------------

-- Wyniki setów
create view set_scores with (security_invoker = true) as
select
  match_id,
  set_number,
  count(*) filter (where winner = 'us')   as pts_us,
  count(*) filter (where winner = 'them') as pts_them
from rallies
group by match_id, set_number;

-- Wynik meczu: sety i punkty w setach (zakładamy, że sety są dokończone)
create view match_results with (security_invoker = true) as
select
  m.id as match_id,
  m.name,
  m.played_on,
  count(*) filter (where s.pts_us   > s.pts_them) as sets_us,
  count(*) filter (where s.pts_them > s.pts_us)   as sets_them,
  string_agg(s.pts_us || ':' || s.pts_them, ', ' order by s.set_number) as set_scores
from matches m
left join set_scores s on s.match_id = m.id
group by m.id;

-- Każda akcja razem z kontekstem (wynik, set, pozycja na boisku, presja)
create view action_facts with (security_invoker = true) as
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
  is_pressure(r.set_number, m.best_of, r.score_us, r.score_them) as pressure
from actions a
join rallies r on r.id = a.rally_id
join matches m on m.id = r.match_id
join players p on p.id = a.player_id;

-- Podstawa: same liczniki (dają się sumować), per zawodnik/mecz/presja
create view stat_counts with (security_invoker = true) as
select
  player_id,
  match_id,
  pressure,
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
group by player_id, match_id, pressure;

-- Gotowe statystyki zawodników. Kolumna scope mówi, jak to czytać:
--   scope = 'overall'  -> cały sezon (match_id i pressure puste)
--   scope = 'pressure' -> osobny wiersz dla pressure = true i false
--   scope = 'match'    -> osobny wiersz dla każdego meczu
create view player_stats with (security_invoker = true) as
with agg as (
  select
    player_id, match_id, pressure,
    case
      when grouping(match_id) = 0 then 'match'
      when grouping(pressure) = 0 then 'pressure'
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
  group by grouping sets ((player_id), (player_id, pressure), (player_id, match_id))
)
select
  p.name as player_name,
  g.player_id, g.scope, g.match_id, g.pressure,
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

-- Skuteczność ataku wg pozycji na boisku (do analizy rotacji)
create view attack_by_position with (security_invoker = true) as
select
  player_id, player_name, court_pos,
  count(*) as att_n,
  count(*) filter (where result = 'kill') as att_kill,
  round(100.0 * count(*) filter (where result = 'kill') / count(*), 1) as att_kill_pct
from action_facts
where type = 'attack'
group by player_id, player_name, court_pos;

-- Dostęp do widoków dla przeglądających (bez logowania)
grant select on set_scores, match_results, action_facts, stat_counts,
                player_stats, attack_by_position to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. PO URUCHOMIENIU: dodaj osoby, które mogą wpisywać dane
-- (1) Supabase -> Authentication -> Users -> utwórz użytkowników (e-mail + hasło)
-- (2) skopiuj ich UID i uruchom:
--
--   insert into scouts (user_id, note) values
--     ('UID-pierwszej-osoby', 'Imię 1'),
--     ('UID-drugiej-osoby',   'Imię 2');
--
-- Przykładowe zapytania:
--   -- skuteczność ataku pod presją vs bez presji
--   select player_name, pressure, att_n, att_kill_pct, att_efficiency
--   from player_stats where scope = 'pressure' order by player_name, pressure;
--
--   -- wyniki meczów
--   select * from match_results order by played_on desc;
-- ---------------------------------------------------------------------
