// Czysta logika meczu siatkarskiego: bez DOM-u i bez sieci, dzięki temu da się ją testować w Node.
//
// Model: stan meczu `s` to zwykły obiekt JSON. Każda funkcja zwraca NOWY stan
// (nie zmienia wejścia), więc cofanie to po prostu przywrócenie poprzedniej kopii.
//
// court[0..5] = zawodnicy na pozycjach 1..6
//   pozycja 1 = zagrywka (tył, prawo), 2 = prawy atak, 3 = środek siatki,
//   4 = lewy atak, 5 = lewa obrona, 6 = środek obrony.

export const ROLE_LABEL = {
  setter: 'Rozgrywający',
  outside: 'Przyjmujący',
  middle: 'Środkowy',
  opposite: 'Atakujący',
  libero: 'Libero',
};
export const ROLE_SHORT = { setter: 'R', outside: 'P', middle: 'Ś', opposite: 'A', libero: 'L' };

// kind 'rating' -> skala 0-3, kind 'result' -> wynik słowny (atak, blok)
export const ACTIONS = {
  serve: { label: 'Zagrywka', kind: 'rating', opts: [[3, 'As'], [2, 'Trudna'], [1, 'Łatwa'], [0, 'Błąd']] },
  receive: { label: 'Przyjęcie', kind: 'rating', opts: [[3, 'Idealne'], [2, 'Dobre'], [1, 'Słabe'], [0, 'Błąd / as rywala']] },
  set: { label: 'Wystawa', kind: 'rating', opts: [[3, 'Idealna'], [2, 'Dobra'], [1, 'Słaba'], [0, 'Błąd']] },
  attack: { label: 'Atak', kind: 'result', opts: [['kill', 'Punkt'], ['continue', 'Obroniony'], ['blocked', 'Zablokowany'], ['error', 'Błąd']] },
  block: { label: 'Blok', kind: 'result', opts: [['kill', 'Punkt'], ['touch', 'Dotknięcie'], ['error', 'Błąd']] },
  dig: { label: 'Obrona', kind: 'rating', opts: [[3, 'Idealna'], [2, 'Dobra'], [1, 'Słaba'], [0, 'Nieudana']] },
};
export const ACTION_ORDER = ['serve', 'receive', 'set', 'attack', 'block', 'dig'];

// Pozycje drugiej linii (indeksy w court[]): 1 = zagrywka, 5 = lewa obrona, 6 = środek obrony.
export const BACK_ROW = [0, 4, 5];

// Które akcje można wpisać danemu zawodnikowi:
//  - blok tylko z pierwszej linii (zawodnik z drugiej linii nie blokuje),
//  - wystawa tylko dla rozgrywającego (rola zagrana w tym meczu).
export function availableActions(role, courtIdx) {
  return ACTION_ORDER.filter((a) => {
    if (a === 'block' && BACK_ROW.includes(courtIdx)) return false;
    if (a === 'set' && role !== 'setter') return false;
    return true;
  });
}

// Powody zakończenia wymiany, gdy klikamy ręcznie ("Punkt nasz" / "Punkt rywala").
export const REASONS_US = [
  ['error', 'Błąd rywala'],
  ['attack', 'Skończony atak'],
  ['ace', 'As serwisowy'],
  ['block', 'Punktowy blok'],
];
export const REASONS_THEM = [
  ['attack', 'Atak rywala'],
  ['error', 'Nasz błąd'],
  ['ace', 'As rywala'],
  ['block', 'Blok rywala'],
];

export const needSets = (bestOf) => Math.ceil(bestOf / 2);
export const setTarget = (setNo, bestOf) => (setNo === bestOf ? 15 : 25);

// Sytuacja wynikowa (wynik PRZED wymianą), ta sama definicja co score_situation() w SQL
// (db/005_pressure_relaxed.sql). Jak zmienisz jedną, zmień drugą.
//   presja       = przeciwnik ma co najmniej 3 punkty więcej niż my,
//   rozluźnienie = my mamy co najmniej 3 punkty więcej niż przeciwnik,
//   neutralnie   = reszta (różnica do 2 punktów w obie strony).
export const PRESSURE_GAP = 3;
export function situation(us, them) {
  if (them - us >= PRESSURE_GAP) return 'pressure';
  if (us - them >= PRESSURE_GAP) return 'relaxed';
  return 'neutral';
}
// setNo i bestOf zostają w sygnaturze dla zgodności; definicja od nich nie zależy.
export const isPressure = (setNo, bestOf, us, them) => situation(us, them) === 'pressure';
export const isRelaxed = (us, them) => situation(us, them) === 'relaxed';

export function setWinner(us, them, setNo, bestOf) {
  const t = setTarget(setNo, bestOf);
  if (Math.max(us, them) >= t && Math.abs(us - them) >= 2) return us > them ? 'us' : 'them';
  return null;
}

// Akcje, po których wymiana kończy się jednoznacznie. Reszta (np. dobre przyjęcie,
// atak "obroniony") nie kończy wymiany, bo piłka żyje dalej.
export function autoEnd(type, rating, result) {
  switch (type) {
    case 'serve':
      if (rating === 3) return { winner: 'us', reason: 'ace' };
      if (rating === 0) return { winner: 'them', reason: 'error' };
      return null;
    case 'receive':
      return rating === 0 ? { winner: 'them', reason: 'ace' } : null;
    case 'set':
      return rating === 0 ? { winner: 'them', reason: 'error' } : null;
    case 'attack':
      if (result === 'kill') return { winner: 'us', reason: 'attack' };
      if (result === 'error') return { winner: 'them', reason: 'error' };
      if (result === 'blocked') return { winner: 'them', reason: 'block' };
      return null; // 'continue': rywal obronił, gramy dalej
    case 'block':
      if (result === 'kill') return { winner: 'us', reason: 'block' };
      if (result === 'error') return { winner: 'them', reason: 'error' };
      return null; // 'touch': piłka żyje
    case 'dig':
      return rating === 0 ? { winner: 'them', reason: 'attack' } : null;
    default:
      return null;
  }
}

// Rotacja zgodnie z ruchem wskazówek zegara: 2->1, 3->2, 4->3, 5->4, 6->5, 1->6
export const rotate = (c) => [c[1], c[2], c[3], c[4], c[5], c[0]];

export const keyOf = (s) => ({ match_id: s.matchId, set_number: s.setNo, rally_number: s.rallyNo });

// ---------------------------------------------------------------- cykl życia meczu

export function startMatch(match) {
  return {
    phase: 'setup',
    matchId: match.id,
    matchName: match.name,
    bestOf: match.best_of,
    setNo: 1,
    setsUs: 0,
    setsThem: 0,
    setupCourt: [null, null, null, null, null, null],
    setupServe: true,
    roles: {}, // rola, w której zawodnik gra w tym meczu: { idZawodnika: 'setter' | ... }
    libero: null, // id zawodnika libero (opcjonalnie), wybierany przy składzie
    liberoAuto: true, // libero samo wchodzi za środkowego w obronie
    liberoFor: {},
    actions: [],
    scoreUs: 0,
    scoreThem: 0,
    rallyNo: 1,
  };
}

export function startSet(s, court, weServe, roleOf) {
  const n = {
    ...structuredClone(s),
    phase: 'live',
    court: [...court],
    weServe,
    setStartCourt: [...court],
    setStartServe: weServe,
    rallyNo: 1,
    scoreUs: 0,
    scoreThem: 0,
    liberoFor: {},
    actions: [],
    setupCourt: undefined,
  };
  applyLibero(n, roleOf);
  return n;
}

export function nextSet(s) {
  return {
    ...structuredClone(s),
    phase: 'setup',
    setNo: s.setNo + 1,
    setupCourt: [...(s.setStartCourt || [null, null, null, null, null, null])],
    setupServe: !s.setStartServe,
    scoreUs: 0,
    scoreThem: 0,
    rallyNo: 1,
    actions: [],
    liberoFor: {},
  };
}

// Libero musi zejść z pierwszej linii (pozycje 2, 3, 4 = indeksy 1, 2, 3):
// wraca na jego miejsce zawodnik, którego zastąpił.
function liberoLeavesFrontRow(n) {
  for (const i of [1, 2, 3]) {
    const id = n.court[i];
    const back = n.liberoFor?.[id];
    if (back != null) {
      n.court[i] = back;
      delete n.liberoFor[id];
    }
  }
}

// Ustawia libero po rotacji lub na starcie seta:
//  1) libero schodzi z pierwszej linii (wraca zastąpiony zawodnik),
//  2) jeśli libero nie ma na boisku, wchodzi za środkowego stojącego w obronie (pozycje 5 i 6).
// Na pozycji 1 (zagrywka) środkowy zostaje, więc libero nie zagrywa.
// roleOf(id) zwraca rolę zawodnika; bez niej nic nie robimy automatycznie.
export function applyLibero(n, roleOf) {
  liberoLeavesFrontRow(n);
  if (!roleOf || n.libero == null || n.liberoAuto === false) return;
  if (n.court.includes(n.libero)) return;
  for (const i of [5, 4]) {
    if (roleOf(n.court[i]) === 'middle') {
      n.liberoFor = n.liberoFor || {};
      n.liberoFor[n.libero] = n.court[i];
      n.court[i] = n.libero;
      return;
    }
  }
}

// Zamyka wymianę: zwraca nowy stan + ładunek do zapisu w bazie.
export function finishRally(s, winner, reason, roleOf) {
  const c = s.court;
  const payload = {
    match_id: s.matchId,
    set_number: s.setNo,
    rally_number: s.rallyNo,
    score_us: s.scoreUs,
    score_them: s.scoreThem,
    we_serve: s.weServe,
    pos1: c[0], pos2: c[1], pos3: c[2], pos4: c[3], pos5: c[4], pos6: c[5],
    winner,
    reason,
    // rola zagrana w tej wymianie przez każdego, kto stoi na boisku (bez wpisu = rola główna z bazy)
    roles: Object.fromEntries(c.filter((id) => s.roles?.[id]).map((id) => [id, s.roles[id]])),
    actions: s.actions.map((a, i) => ({
      seq: i + 1,
      player_id: a.player_id,
      type: a.type,
      rating: a.rating ?? null,
      result: a.result ?? null,
    })),
  };

  const n = structuredClone(s);
  n.actions = [];
  n.rallyNo = s.rallyNo + 1;
  if (winner === 'us') {
    n.scoreUs += 1;
    if (!s.weServe) {
      // odzyskaliśmy zagrywkę: rotacja
      n.court = rotate(s.court);
      n.weServe = true;
      applyLibero(n, roleOf);
    }
  } else {
    n.scoreThem += 1;
    n.weServe = false;
  }

  const sw = setWinner(n.scoreUs, n.scoreThem, n.setNo, n.bestOf);
  if (sw) {
    if (sw === 'us') n.setsUs += 1;
    else n.setsThem += 1;
    n.lastSet = { no: n.setNo, us: n.scoreUs, them: n.scoreThem };
    const need = needSets(n.bestOf);
    n.phase = n.setsUs >= need || n.setsThem >= need ? 'matchover' : 'setover';
  }
  return { state: n, payload };
}

// Zmiana zawodnika na pozycji idx. isLibero(id) mówi, czy dany zawodnik to libero.
export function substitute(s, idx, inId, isLibero) {
  const n = structuredClone(s);
  const out = n.court[idx];
  n.liberoFor = n.liberoFor || {};
  if (isLibero(out)) delete n.liberoFor[out];
  n.court[idx] = inId;
  if (isLibero(inId)) n.liberoFor[inId] = out;
  return n;
}

// Czy libero stoi w pierwszej linii (np. po wznowieniu meczu z bazy)?
export function liberoInFront(s, isLibero) {
  return [1, 2, 3].some((i) => isLibero(s.court?.[i]));
}

// Odtwarza stan meczu z wymian zapisanych w bazie (do wznowienia wpisywania).
export function reconstruct(match, rows, roleOf) {
  const s = startMatch(match);
  if (!rows.length) return s;

  const bySet = new Map();
  for (const r of rows) {
    if (!bySet.has(r.set_number)) bySet.set(r.set_number, []);
    bySet.get(r.set_number).push(r);
  }
  const setNos = [...bySet.keys()].sort((a, b) => a - b);
  const lastNo = setNos[setNos.length - 1];
  const after = (r) => [r.score_us + (r.winner === 'us' ? 1 : 0), r.score_them + (r.winner === 'them' ? 1 : 0)];

  let setsUs = 0;
  let setsThem = 0;
  for (const no of setNos) {
    if (no === lastNo) continue;
    const rs = bySet.get(no);
    const [u, t] = after(rs[rs.length - 1]);
    if (u > t) setsUs += 1;
    else setsThem += 1;
  }

  const rs = bySet.get(lastNo);
  const first = rs[0];
  const last = rs[rs.length - 1];
  const court = (r) => [r.pos1, r.pos2, r.pos3, r.pos4, r.pos5, r.pos6];
  const base = {
    ...s,
    phase: 'live',
    setNo: lastNo,
    setsUs,
    setsThem,
    setStartCourt: court(first),
    setStartServe: first.we_serve,
    court: court(last),
    weServe: last.we_serve,
    scoreUs: last.score_us,
    scoreThem: last.score_them,
    rallyNo: last.rally_number,
    setupCourt: undefined,
  };
  // role zagrane w ostatniej wymianie (starsze wymiany ich nie mają: wtedy działa rola główna z bazy)
  base.roles = { ...(last.roles || {}) };
  const roleNow = (id) => base.roles[id] ?? roleOf?.(id);
  if (roleOf) {
    // Odtwórz libero: jeśli stoi na boisku, zastąpił środkowego ze składu startowego, którego teraz nie ma.
    const lib = base.court.find((id) => roleNow(id) === 'libero');
    if (lib != null) {
      base.libero = lib;
      const off = base.setStartCourt.find((id) => roleNow(id) === 'middle' && !base.court.includes(id));
      if (off != null) base.liberoFor = { [lib]: off };
    }
  }
  // dalej rola bierze się z roli zagranej w tym meczu, a dopiero potem z roli głównej
  return finishRally(base, last.winner, last.reason, roleOf && roleNow).state;
}
