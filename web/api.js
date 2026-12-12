// Warstwa danych: Supabase + kolejka offline.
//
// Wpisywanie meczu NIGDY nie czeka na sieć: każda zakończona wymiana trafia do kolejki
// w localStorage, a kolejka jest wysyłana w tle (od razu, co 15 s i po powrocie zasięgu).
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const configured = !/TWOJ-PROJEKT/.test(SUPABASE_URL);
// Własna "blokada" sesji: domyślnie biblioteka używa navigator.locks współdzielonego między kartami.
// Jedna zawieszona karta (np. ze starą wersją aplikacji) potrafi wtedy zablokować logowanie
// i każde zapytanie na zawsze. Tu blokada nie czeka na inne karty; w zamian używamy jednej karty naraz.
export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { lock: async (_name, _acquireTimeout, fn) => await fn() },
});

// Żaden krok interfejsu nie może czekać na sieć w nieskończoność.
export const withTimeout = (p, ms, what) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what}: brak odpowiedzi z serwera`)), ms))]);

const load = (k, d) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : d;
  } catch {
    return d;
  }
};
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* pełny lub zablokowany localStorage: aplikacja działa dalej, bez trwałości */
  }
};

// ------------------------------------------------------------------ kolejka wysyłania

let queue = load('vs_queue', []); // [{op:'save'|'delete', key:{match_id,set_number,rally_number}, payload?}]
let inflight = false;
let lastError = null;
const listeners = new Set();
const emit = () => listeners.forEach((f) => f());
const persist = () => save('vs_queue', queue);
const sameKey = (a, b) =>
  a.match_id === b.match_id && a.set_number === b.set_number && a.rally_number === b.rally_number;

export const onSync = (f) => listeners.add(f);
export const syncStatus = () => ({ pending: queue.length, error: lastError, busy: inflight });

export function enqueueSave(payload) {
  const key = { match_id: payload.match_id, set_number: payload.set_number, rally_number: payload.rally_number };
  queue.push({ op: 'save', key, payload });
  persist();
  emit();
  flush();
}

// Cofnięcie zakończonej wymiany: jeśli jeszcze nie wysłana, po prostu ją wyrzucamy z kolejki,
// w przeciwnym razie dokładamy polecenie usunięcia (kolejka jest wykonywana po kolei).
export function cancelRally(key) {
  const i = queue.findIndex((o) => o.op === 'save' && sameKey(o.key, key));
  if (i > 0 || (i === 0 && !inflight)) {
    queue.splice(i, 1);
  } else {
    queue.push({ op: 'delete', key });
  }
  persist();
  emit();
  flush();
}

export async function flush() {
  if (inflight || !queue.length) return;
  inflight = true;
  emit();
  try {
    while (queue.length) {
      const op = queue[0];
      let error;
      if (op.op === 'save') {
        ({ error } = await sb.rpc('save_rally', { p: op.payload }));
      } else {
        ({ error } = await sb
          .from('rallies')
          .delete()
          .eq('match_id', op.key.match_id)
          .eq('set_number', op.key.set_number)
          .eq('rally_number', op.key.rally_number));
      }
      if (error) throw error;
      queue.shift();
      persist();
      emit();
    }
    lastError = null;
  } catch (e) {
    lastError = e?.message || String(e);
  } finally {
    inflight = false;
    emit();
  }
}

// Gdy jeden wpis blokuje kolejkę trwałym błędem, można go świadomie porzucić.
export function dropFirst() {
  queue.shift();
  lastError = null;
  persist();
  emit();
  flush();
}

setInterval(flush, 15000);
window.addEventListener('online', flush);

// ------------------------------------------------------------------ logowanie

export const getUser = async () => (await sb.auth.getSession()).data.session?.user ?? null;
export const signIn = (email, password) => sb.auth.signInWithPassword({ email, password });
export const signOut = () => sb.auth.signOut();
// UWAGA: wewnątrz callbacku onAuthStateChange nie wolno czekać na inne wywołania Supabase
// (biblioteka trzyma wtedy blokadę sesji i potrafi się zakleszczyć), dlatego odraczamy je o jeden tik.
export const onAuth = (f) =>
  sb.auth.onAuthStateChange((_evt, session) => {
    const user = session?.user ?? null;
    setTimeout(() => f(user), 0);
  });

export async function amScout() {
  const { data, error } = await sb.rpc('am_scout');
  if (error) throw error;
  return !!data;
}

// ------------------------------------------------------------------ odczyt / zapis

const must = ({ data, error }) => {
  if (error) throw error;
  return data;
};

export const listPlayers = async () =>
  must(await sb.from('players').select('*').order('jersey_number', { nullsFirst: false }).order('name'));
export const listMatches = async () =>
  must(await sb.from('match_results').select('*').order('played_on', { ascending: false }).order('match_id', { ascending: false }));
export const listStats = async () => must(await sb.from('player_stats').select('*'));
export const listRallies = async (matchId) =>
  must(await sb.from('rallies').select('*').eq('match_id', matchId).order('set_number').order('rally_number'));

export const getMatch = async (id) => must(await sb.from('matches').select('*').eq('id', id).single());
export const createMatch = async (m) => must(await sb.from('matches').insert(m).select().single());
// Jeśli migracja db/004 nie została jeszcze uruchomiona (brak kolumny roles), dodajemy zawodnika bez niej.
export const addPlayer = async (p) => {
  const r = await sb.from('players').insert(p).select().single();
  if (r.error && /roles/i.test(r.error.message || '')) {
    const { roles, ...rest } = p;
    return must(await sb.from('players').insert(rest).select().single());
  }
  return must(r);
};
export const updatePlayerRoles = async (id, role, roles) => must(await sb.from('players').update({ role, roles }).eq('id', id));
export const listRoleStats = async () => must(await sb.from('role_stats').select('*'));
export const setPlayerActive = async (id, active) => must(await sb.from('players').update({ active }).eq('id', id));
