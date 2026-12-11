-- =====================================================================
-- Uprawnienia dla ról API Supabase (anon = niezalogowani, authenticated = zalogowani).
-- Uruchom PO schema.sql i 002_app_functions.sql. Można uruchamiać wielokrotnie.
--
-- Nowe projekty Supabase nie nadają tabelom z automatu uprawnień dla tych ról,
-- więc bez tego pliku API zwraca "permission denied for table ...".
-- Same uprawnienia tylko otwierają drzwi: o tym, KTO i CO może zrobić,
-- dalej decydują polityki RLS z schema.sql (zapis tylko dla osób z tabeli scouts).
-- =====================================================================

grant usage on schema public to anon, authenticated;

-- odczyt dla wszystkich (statystyki są publiczne dla osób z linkiem)
grant select on players, matches, rallies, actions to anon, authenticated;

-- zapis tylko dla zalogowanych (a RLS i tak wpuści wyłącznie scouts)
grant insert, update, delete on players, matches, rallies, actions to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- widoki ze statystykami (powtórzone z schema.sql, na wypadek ręcznych zmian)
grant select on set_scores, match_results, action_facts, stat_counts,
                player_stats, attack_by_position to anon, authenticated;

-- lista osób z uprawnieniami nie jest dostępna przez API w ogóle
revoke all on scouts from anon, authenticated;

-- funkcje używane przez widoki i aplikację
grant execute on function is_pressure(int, int, int, int) to anon, authenticated;
grant execute on function is_scout() to anon, authenticated;
grant execute on function am_scout() to anon, authenticated;
grant execute on function save_rally(jsonb) to authenticated;
