-- =====================================================================
-- Funkcje pomocnicze dla aplikacji. Uruchom PO schema.sql
-- (Supabase -> SQL Editor -> Run). Można uruchamiać wielokrotnie.
-- =====================================================================

-- Czy zalogowany użytkownik jest "wpisującym"? Tabela scouts jest ukryta
-- przed API, więc aplikacja pyta o to tą funkcją.
create or replace function am_scout()
returns boolean
language sql
stable
as $$
  select is_scout()
$$;

revoke execute on function am_scout() from public;
grant execute on function am_scout() to anon, authenticated;

-- Zapisuje jedną wymianę razem z jej akcjami w jednej transakcji.
-- Bezpieczne przy ponawianiu (aplikacja wysyła zaległe wymiany po powrocie zasięgu):
--  * wymiana jeszcze nie istnieje -> zapisujemy ją i akcje,
--  * wymiana istnieje i jest identyczna -> to ponowienie, nic nie robimy,
--  * wymiana istnieje, ale się różni -> błąd (dwie osoby wpisują ten sam mecz naraz).
-- Działa z uprawnieniami wywołującego, więc obowiązują polityki RLS (tylko scouts).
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
    pos1, pos2, pos3, pos4, pos5, pos6, winner, reason
  )
  values (
    (p->>'match_id')::bigint, (p->>'set_number')::smallint, (p->>'rally_number')::smallint,
    (p->>'score_us')::smallint, (p->>'score_them')::smallint, (p->>'we_serve')::boolean,
    (p->>'pos1')::bigint, (p->>'pos2')::bigint, (p->>'pos3')::bigint,
    (p->>'pos4')::bigint, (p->>'pos5')::bigint, (p->>'pos6')::bigint,
    p->>'winner', p->>'reason'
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
