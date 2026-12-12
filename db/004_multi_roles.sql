-- =====================================================================
-- Wiele ról na zawodnika + rola faktycznie zagrana w każdej wymianie.
-- Uruchom PO schema.sql, 002 i 003. Można uruchamiać wielokrotnie, nie traci danych.
--
--  players.role   = rola GŁÓWNA (domyślna w aplikacji), bez zmian,
--  players.roles  = wszystkie role, na których zawodnik potrafi grać (zawsze zawiera role główną),
--  rallies.roles  = rola zagrana w tej wymianie, np. {"12":"setter","7":"libero"} (id zawodnika -> rola).
-- Dzięki temu statystyki można liczyć osobno: "Kuba jako przyjmujący" vs "Kuba jako atakujący".
-- =====================================================================

-- 1. role zawodnika
alter table players add column if not exists roles text[] not null default '{}';

-- zawsze zawiera rolę główną i nie ma duplikatów
create or replace function players_fix_roles()
returns trigger
language plpgsql
as $$
begin
  new.roles := (
    select array_agg(distinct r order by r)
    from unnest(coalesce(new.roles, '{}'::text[]) || new.role) as r
  );
  return new;
end;
$$;

drop trigger if exists players_roles_trg on players;
create trigger players_roles_trg
  before insert or update on players
  for each row execute function players_fix_roles();

alter table players drop constraint if exists players_roles_valid;
alter table players add constraint players_roles_valid
  check (roles <@ array['setter','outside','middle','opposite','libero']::text[]);

-- uzupełnij istniejących zawodników (wyzwala trigger)
update players set role = role;

-- 2. rola zagrana w wymianie
alter table rallies add column if not exists roles jsonb;

-- 3. zapis wymiany z rolami (to samo co w 002, plus kolumna roles)
create or replace function save_rally(p jsonb)
returns bigint
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id  bigint;
  v_old rallies;
begin
  insert into rallies (
    match_id, set_number, rally_number, score_us, score_them, we_serve,
    pos1, pos2, pos3, pos4, pos5, pos6, winner, reason, roles
  )
  values (
    (p->>'match_id')::bigint, (p->>'set_number')::smallint, (p->>'rally_number')::smallint,
    (p->>'score_us')::smallint, (p->>'score_them')::smallint, (p->>'we_serve')::boolean,
    (p->>'pos1')::bigint, (p->>'pos2')::bigint, (p->>'pos3')::bigint,
    (p->>'pos4')::bigint, (p->>'pos5')::bigint, (p->>'pos6')::bigint,
    p->>'winner', p->>'reason', p->'roles'
  )
  on conflict (match_id, set_number, rally_number) do nothing
  returning id into v_id;

  if v_id is null then
    select * into v_old from rallies
     where match_id     = (p->>'match_id')::bigint
       and set_number   = (p->>'set_number')::smallint
       and rally_number = (p->>'rally_number')::smallint;

    if (v_old.score_us, v_old.score_them, v_old.we_serve, v_old.winner, v_old.reason,
        v_old.pos1, v_old.pos2, v_old.pos3, v_old.pos4, v_old.pos5, v_old.pos6)
       is distinct from
       ((p->>'score_us')::smallint, (p->>'score_them')::smallint, (p->>'we_serve')::boolean,
        p->>'winner', p->>'reason',
        (p->>'pos1')::bigint, (p->>'pos2')::bigint, (p->>'pos3')::bigint,
        (p->>'pos4')::bigint, (p->>'pos5')::bigint, (p->>'pos6')::bigint)
    then
      raise exception 'Konflikt: wymiana % / set % / nr % już istnieje i się różni (czy ktoś inny wpisuje ten sam mecz?)',
        p->>'match_id', p->>'set_number', p->>'rally_number';
    end if;
    return v_old.id;
  end if;

  insert into actions (rally_id, seq, player_id, type, rating, result)
  select v_id,
         (a->>'seq')::smallint,
         (a->>'player_id')::bigint,
         a->>'type',
         (a->>'rating')::smallint,
         a->>'result'
  from jsonb_array_elements(coalesce(p->'actions', '[]'::jsonb)) a;

  return v_id;
end;
$$;

revoke execute on function save_rally(jsonb) from public, anon;
grant execute on function save_rally(jsonb) to authenticated;

-- 4. widok akcji z rolą zagraną (nowa kolumna na końcu, reszta bez zmian)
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
  -- starsze wymiany (bez zapisanych ról) liczymy jako rola główna zawodnika
  coalesce(r.roles ->> (a.player_id::text), p.role) as role_played
from actions a
join rallies r on r.id = a.rally_id
join matches m on m.id = r.match_id
join players p on p.id = a.player_id;

-- 5. statystyki osobno dla każdej roli, na której zawodnik grał
create or replace view role_stats with (security_invoker = true) as
select
  player_id,
  player_name,
  role_played,
  count(distinct match_id) as matches,
  count(*) filter (where type = 'serve')                                   as serve_n,
  round(avg(rating) filter (where type = 'serve'), 2)                      as serve_avg,
  count(*) filter (where type = 'receive')                                 as rec_n,
  round(avg(rating) filter (where type = 'receive'), 2)                    as rec_avg,
  count(*) filter (where type = 'set')                                     as set_n,
  round(avg(rating) filter (where type = 'set'), 2)                        as set_avg,
  count(*) filter (where type = 'attack')                                  as att_n,
  round(100.0 * count(*) filter (where type = 'attack' and result = 'kill')
        / nullif(count(*) filter (where type = 'attack'), 0), 1)           as att_kill_pct,
  count(*) filter (where type = 'block' and result = 'kill')               as blk_kill,
  count(*) filter (where type = 'dig')                                     as dig_n,
  round(avg(rating) filter (where type = 'dig'), 2)                        as dig_avg
from action_facts
group by player_id, player_name, role_played;

grant select on action_facts, role_stats to anon, authenticated;
