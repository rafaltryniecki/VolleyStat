import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../web/game.js';

const match = { id: 1, name: 'Test', best_of: 5 };
const libero = (id) => id === 99;

function live(court = [1, 2, 3, 4, 5, 6], weServe = true) {
  return G.startSet(G.startMatch(match), court, weServe);
}

test('rotacja przesuwa zawodników zgodnie z ruchem wskazówek zegara', () => {
  assert.deepEqual(G.rotate([1, 2, 3, 4, 5, 6]), [2, 3, 4, 5, 6, 1]);
});

test('punkt na własnej zagrywce nie rotuje', () => {
  const { state } = G.finishRally(live(), 'us', 'ace');
  assert.deepEqual(state.court, [1, 2, 3, 4, 5, 6]);
  assert.equal(state.scoreUs, 1);
  assert.equal(state.weServe, true);
});

test('punkt po zagrywce rywala rotuje i oddaje nam zagrywkę', () => {
  const { state } = G.finishRally(live([1, 2, 3, 4, 5, 6], false), 'us', 'attack');
  assert.deepEqual(state.court, [2, 3, 4, 5, 6, 1]);
  assert.equal(state.weServe, true);
});

test('punkt rywala zabiera nam zagrywkę bez rotacji', () => {
  const { state } = G.finishRally(live(), 'them', 'error');
  assert.equal(state.weServe, false);
  assert.equal(state.scoreThem, 1);
  assert.deepEqual(state.court, [1, 2, 3, 4, 5, 6]);
});

test('payload zapisuje stan PRZED wymianą i akcje w kolejności', () => {
  let s = live();
  s.actions.push({ player_id: 1, type: 'serve', rating: 2 }, { player_id: 3, type: 'block', result: 'touch' });
  s.scoreUs = 7;
  s.scoreThem = 9;
  s.rallyNo = 17;
  const { payload } = G.finishRally(s, 'them', 'attack');
  assert.equal(payload.score_us, 7);
  assert.equal(payload.score_them, 9);
  assert.equal(payload.rally_number, 17);
  assert.equal(payload.pos1, 1);
  assert.equal(payload.pos6, 6);
  assert.deepEqual(payload.actions.map((a) => [a.seq, a.type, a.rating, a.result]), [
    [1, 'serve', 2, null],
    [2, 'block', null, 'touch'],
  ]);
});

test('finishRally nie modyfikuje stanu wejściowego', () => {
  const s = live();
  const copy = structuredClone(s);
  G.finishRally(s, 'us', 'ace');
  assert.deepEqual(s, copy);
});

test('libero schodzi z pierwszej linii po rotacji i wraca środkowy', () => {
  // libero (99) zastąpił środkowego (3) na pozycji 5 (indeks 4); po rotacji ląduje na pozycji 4 (indeks 3)
  let s = live([1, 2, 7, 4, 3, 6], false);
  s = G.substitute(s, 4, 99, libero);
  assert.deepEqual(s.liberoFor, { 99: 3 });
  const { state } = G.finishRally(s, 'us', 'attack');
  // po rotacji court = [2,7,4,99,6,1]: libero na indeksie 3 -> wraca 3
  assert.equal(state.court[3], 3);
  assert.deepEqual(state.liberoFor, {});
});

test('libero na tyłach zostaje po rotacji', () => {
  let s = live([1, 2, 3, 4, 5, 6], false);
  s = G.substitute(s, 5, 99, libero); // libero za zawodnika z pozycji 6
  const { state } = G.finishRally(s, 'us', 'attack');
  // rotacja: indeks 5 -> indeks 4 (pozycja 5), nadal tył
  assert.equal(state.court[4], 99);
});

test('zmiana libero na zwykłego zawodnika czyści liberoFor', () => {
  let s = live();
  s = G.substitute(s, 5, 99, libero);
  s = G.substitute(s, 5, 6, libero);
  assert.deepEqual(s.liberoFor, {});
  assert.equal(s.court[5], 6);
});

test('wykrywanie końca seta: 25 z przewagą 2, nie 25:24', () => {
  assert.equal(G.setWinner(25, 24, 1, 5), null);
  assert.equal(G.setWinner(26, 24, 1, 5), 'us');
  assert.equal(G.setWinner(20, 25, 2, 5), 'them');
  assert.equal(G.setWinner(15, 13, 5, 5), 'us'); // set decydujący do 15
  assert.equal(G.setWinner(15, 14, 5, 5), null);
  assert.equal(G.setWinner(15, 13, 3, 5), null); // set 3 z 5 do 25
  assert.equal(G.setWinner(15, 13, 3, 3), 'us'); // set 3 z 3 do 15
});

test('koniec seta ustawia fazę i liczy sety, koniec meczu po 3 setach', () => {
  let s = live();
  s.scoreUs = 24;
  s.scoreThem = 20;
  let r = G.finishRally(s, 'us', 'attack');
  assert.equal(r.state.phase, 'setover');
  assert.equal(r.state.setsUs, 1);
  assert.deepEqual(r.state.lastSet, { no: 1, us: 25, them: 20 });

  s = live();
  s.setsUs = 2;
  s.scoreUs = 24;
  s.scoreThem = 10;
  r = G.finishRally(s, 'us', 'attack');
  assert.equal(r.state.phase, 'matchover');
});

test('nextSet: kolejny set, wynik 0:0, składem startowym poprzedniego i zmianą zagrywki', () => {
  let s = live([1, 2, 3, 4, 5, 6], true);
  s = G.nextSet(s);
  assert.equal(s.phase, 'setup');
  assert.equal(s.setNo, 2);
  assert.deepEqual(s.setupCourt, [1, 2, 3, 4, 5, 6]);
  assert.equal(s.setupServe, false);
});

test('autoEnd: jednoznaczne zakończenia vs gra toczy się dalej', () => {
  assert.deepEqual(G.autoEnd('serve', 3), { winner: 'us', reason: 'ace' });
  assert.deepEqual(G.autoEnd('serve', 0), { winner: 'them', reason: 'error' });
  assert.equal(G.autoEnd('serve', 2), null);
  assert.equal(G.autoEnd('receive', 3), null);
  assert.deepEqual(G.autoEnd('receive', 0), { winner: 'them', reason: 'ace' });
  assert.deepEqual(G.autoEnd('attack', null, 'kill'), { winner: 'us', reason: 'attack' });
  assert.equal(G.autoEnd('attack', null, 'continue'), null); // obroniony przez rywala
  assert.deepEqual(G.autoEnd('attack', null, 'blocked'), { winner: 'them', reason: 'block' });
  assert.equal(G.autoEnd('block', null, 'touch'), null);
  assert.deepEqual(G.autoEnd('block', null, 'kill'), { winner: 'us', reason: 'block' });
  assert.equal(G.autoEnd('dig', 2), null);
});

test('sytuacja wynikowa: presja = rywal +3, rozluźnienie = my +3, reszta neutralnie', () => {
  // różnica dokładnie 3 w obie strony
  assert.equal(G.situation(0, 3), 'pressure');
  assert.equal(G.situation(10, 13), 'pressure');
  assert.equal(G.situation(3, 0), 'relaxed');
  assert.equal(G.situation(13, 10), 'relaxed');
  // różnica 2 i mniej: neutralnie
  assert.equal(G.situation(0, 2), 'neutral');
  assert.equal(G.situation(2, 0), 'neutral');
  assert.equal(G.situation(20, 20), 'neutral');
  assert.equal(G.situation(24, 22), 'neutral');
  // większa różnica dalej liczy się
  assert.equal(G.situation(5, 12), 'pressure');
  assert.equal(G.situation(12, 5), 'relaxed');
});

test('definicja nie zależy od numeru seta ani punktów (isPressure / isRelaxed)', () => {
  assert.equal(G.isPressure(1, 5, 0, 3), true);
  assert.equal(G.isPressure(5, 5, 10, 13), true);
  assert.equal(G.isPressure(3, 3, 22, 25), true);
  assert.equal(G.isPressure(1, 5, 20, 20), false, 'dawna definicja (wysoki wynik) już nie obowiązuje');
  assert.equal(G.isPressure(1, 5, 3, 0), false);
  assert.equal(G.isRelaxed(3, 0), true);
  assert.equal(G.isRelaxed(0, 3), false);
  assert.equal(G.isRelaxed(2, 0), false);
});

test('reconstruct odtwarza stan z wymian w bazie', () => {
  // dwie wymiany w secie 1: pierwsza wygrana przez rywala, druga przez nas na zagrywce rywala (rotacja)
  const mk = (n, su, st, serve, winner, c) => ({
    set_number: 1, rally_number: n, score_us: su, score_them: st, we_serve: serve, winner, reason: 'attack',
    pos1: c[0], pos2: c[1], pos3: c[2], pos4: c[3], pos5: c[4], pos6: c[5],
  });
  const rows = [
    mk(1, 0, 0, true, 'them', [1, 2, 3, 4, 5, 6]),
    mk(2, 0, 1, false, 'us', [1, 2, 3, 4, 5, 6]),
  ];
  const s = G.reconstruct(match, rows);
  assert.equal(s.phase, 'live');
  assert.equal(s.scoreUs, 1);
  assert.equal(s.scoreThem, 1);
  assert.equal(s.rallyNo, 3);
  assert.equal(s.weServe, true);
  assert.deepEqual(s.court, [2, 3, 4, 5, 6, 1]);
  assert.deepEqual(s.setStartCourt, [1, 2, 3, 4, 5, 6]);
});

test('reconstruct: policzone wygrane sety i set zakończony', () => {
  const row = (set, n, su, st, winner) => ({
    set_number: set, rally_number: n, score_us: su, score_them: st, we_serve: true, winner, reason: 'ace',
    pos1: 1, pos2: 2, pos3: 3, pos4: 4, pos5: 5, pos6: 6,
  });
  const rows = [row(1, 49, 24, 20, 'us'), row(2, 1, 0, 0, 'us'), row(2, 45, 24, 25, 'them')];
  // set 2: 24:25 po wymianie nr 45 wygranej przez rywala -> 24:26, set zakończony
  const s = G.reconstruct(match, rows);
  assert.equal(s.setsUs, 1);
  assert.equal(s.setsThem, 1);
  assert.equal(s.phase, 'setover');
  assert.equal(s.setNo, 2);
});

// ---------------------------------------------------------------- libero automatycznie
// 5-1: rozgrywający 1, atakujący 2, środkowi 3 i 6, przyjmujący 4 i 5, libero 99
const ROLE = { 1: 'setter', 2: 'opposite', 3: 'middle', 4: 'outside', 5: 'outside', 6: 'middle', 99: 'libero' };
const roleOf = (id) => ROLE[id];

function withLibero(court, auto = true) {
  const m = G.startMatch(match);
  m.libero = 99;
  m.liberoAuto = auto;
  return G.startSet(m, court, false, roleOf);
}

test('libero od startu seta wchodzi za środkowego w obronie (pozycja 6)', () => {
  const s = withLibero([1, 2, 3, 4, 5, 6]); // środkowy 6 stoi na pozycji 6
  assert.deepEqual(s.court, [1, 2, 3, 4, 5, 99]);
  assert.deepEqual(s.liberoFor, { 99: 6 });
  assert.deepEqual(s.setStartCourt, [1, 2, 3, 4, 5, 6], 'skład startowy zostaje bez libero');
});

test('libero: pełny cykl rotacji (wchodzi, przechodzi na 5, schodzi z pierwszej linii, wchodzi za drugiego środkowego)', () => {
  let s = withLibero([1, 2, 3, 4, 5, 6]);
  const step = () => {
    s.weServe = false; // odzyskujemy zagrywkę => rotacja
    s = G.finishRally(s, 'us', 'attack', roleOf).state;
    return s.court.join(',');
  };
  assert.equal(step(), '2,3,4,5,99,1', 'libero na pozycji 5');
  assert.equal(step(), '3,4,5,6,1,2', 'libero zszedł z pierwszej linii, wrócił środkowy 6');
  assert.equal(step(), '4,5,6,1,2,99', 'środkowy 3 trafił do obrony (pozycja 6) i dostał libero');
});

test('libero: dokładna kolejność pozycji w czterech rotacjach', () => {
  let s = withLibero([1, 2, 3, 4, 5, 6]);
  const seq = [];
  for (let i = 0; i < 6; i++) {
    seq.push(s.court.join(','));
    s.weServe = false;
    s = G.finishRally(s, 'us', 'attack', roleOf).state;
  }
  assert.deepEqual(seq, [
    '1,2,3,4,5,99',
    '2,3,4,5,99,1',
    '3,4,5,6,1,2', // libero zszedł (pozycja 4 -> pierwsza linia), środkowy 6 wrócił; środkowy 3 na pozycji 1 zagrywa
    '4,5,6,1,2,99', // środkowy 3 w obronie na pozycji 6 -> libero
    '5,6,1,2,99,4',
    '6,1,2,3,4,5', // libero zszedł z pierwszej linii, wrócił środkowy 3
  ]);
});

test('libero nie wchodzi za środkowego na pozycji 1 (nie zagrywa)', () => {
  const s = withLibero([6, 2, 3, 4, 5, 1]); // środkowy 6 na pozycji 1
  assert.equal(s.court[0], 6);
  assert.equal(s.court.includes(99), false);
});

test('liberoAuto=false: libero nie wchodzi automatycznie', () => {
  const s = withLibero([1, 2, 3, 4, 5, 6], false);
  assert.equal(s.court.includes(99), false);
  const r = G.finishRally(Object.assign(s, { weServe: false }), 'us', 'attack', roleOf).state;
  assert.equal(r.court.includes(99), false);
});

test('bez libero (null) nic się nie zmienia', () => {
  const m = G.startMatch(match);
  const s = G.startSet(m, [1, 2, 3, 4, 5, 6], false, roleOf);
  assert.deepEqual(s.court, [1, 2, 3, 4, 5, 6]);
});

test('reconstruct odtwarza libero i zastąpionego środkowego', () => {
  // w bazie zapisane są pozycje FAKTYCZNE (z libero na pozycji 6)
  const row = (n, su, st, serve, winner, c) => ({
    set_number: 1, rally_number: n, score_us: su, score_them: st, we_serve: serve, winner, reason: 'attack',
    pos1: c[0], pos2: c[1], pos3: c[2], pos4: c[3], pos5: c[4], pos6: c[5],
  });
  const rows = [row(1, 0, 0, false, 'them', [1, 2, 3, 4, 5, 99])];
  // wymiana 1 wygrana przez rywala: bez rotacji; libero nadal na pozycji 6
  // składu startowego nie znamy z pos* (tu pos6=99), więc środkowy nie zostanie odtworzony: libero i tak rozpoznany
  const s = G.reconstruct(match, rows, roleOf);
  assert.equal(s.libero, 99);
  assert.deepEqual(s.court, [1, 2, 3, 4, 5, 99]);
});

// ---------------------------------------------------------------- role zagrane w meczu
test('payload niesie role zagrane przez zawodników na boisku', () => {
  let s = live([1, 2, 3, 4, 5, 6]);
  s.roles = { 1: 'setter', 2: 'outside', 3: 'middle', 4: 'outside', 5: 'opposite', 99: 'libero' };
  const { payload } = G.finishRally(s, 'us', 'ace');
  assert.deepEqual(payload.roles, { 1: 'setter', 2: 'outside', 3: 'middle', 4: 'outside', 5: 'opposite' }, 'bez zawodnika 6 (brak roli = rola główna) i bez libero na ławce');
});

test('ta sama osoba może grać raz jako przyjmujący, raz jako rozgrywający', () => {
  let s = live([1, 2, 3, 4, 5, 6]);
  s.roles = { 2: 'outside' };
  assert.equal(G.finishRally(s, 'us', 'ace').payload.roles[2], 'outside');
  s = structuredClone(s);
  s.roles[2] = 'setter';
  assert.equal(G.finishRally(s, 'us', 'ace').payload.roles[2], 'setter');
});

test('libero automatycznie: o środkowym decyduje rola zagrana, nie rola główna', () => {
  // zawodnik 5 ma w bazie rolę główną 'outside', ale dziś gra jako środkowy
  const dbRole = { 1: 'setter', 2: 'opposite', 3: 'middle', 4: 'outside', 5: 'outside', 6: 'outside', 99: 'libero' };
  const m = G.startMatch(match);
  m.libero = 99;
  m.roles = { 5: 'middle' };
  const roleNow = (id) => m.roles[id] ?? dbRole[id];
  const s = G.startSet(m, [1, 2, 3, 4, 6, 5], false, roleNow); // 'dzisiejszy środkowy' 5 stoi na pozycji 6
  assert.deepEqual(s.court, [1, 2, 3, 4, 6, 99]);
  assert.deepEqual(s.liberoFor, { 99: 5 });
});

test('reconstruct odtwarza role zagrane i libero na podstawie ról zapisanych w wymianie', () => {
  const dbRole = { 1: 'setter', 2: 'outside', 3: 'outside', 4: 'middle', 5: 'outside', 6: 'opposite', 99: 'libero' };
  const row = {
    set_number: 1, rally_number: 1, score_us: 0, score_them: 0, we_serve: false, winner: 'them', reason: 'attack',
    pos1: 1, pos2: 6, pos3: 4, pos4: 2, pos5: 3, pos6: 99,
    roles: { 5: 'middle', 99: 'libero' }, // zawodnik 5 grał jako środkowy (i został zastąpiony przez libero)
  };
  const first = { ...row, rally_number: 1, pos6: 5 }; // w pierwszej wymianie 5 stał jeszcze na pozycji 6
  const s = G.reconstruct(match, [first, row].map((r, i) => ({ ...r, rally_number: i + 1 })), (id) => dbRole[id]);
  assert.equal(s.libero, 99);
  assert.equal(s.roles[5], 'middle');
  assert.deepEqual(s.liberoFor, { 99: 5 });
});

// ---------------------------------------------------------------- dostępne akcje (pozycja i rola)
test('availableActions: blok tylko z pierwszej linii', () => {
  // indeksy 1, 2, 3 = pozycje 2, 3, 4 (siatka); 0, 4, 5 = pozycje 1, 5, 6 (druga linia)
  for (const i of [1, 2, 3]) assert.ok(G.availableActions('outside', i).includes('block'), `pozycja ${i + 1}`);
  for (const i of [0, 4, 5]) assert.ok(!G.availableActions('outside', i).includes('block'), `pozycja ${i + 1}`);
});

test('availableActions: wystawa tylko dla rozgrywającego, niezależnie od pozycji', () => {
  for (const role of ['outside', 'middle', 'opposite', 'libero']) {
    assert.ok(!G.availableActions(role, 1).includes('set'), role);
  }
  assert.ok(G.availableActions('setter', 1).includes('set'));
  assert.ok(G.availableActions('setter', 5).includes('set'), 'rozgrywający w obronie nadal wystawia');
});

test('availableActions: pełne zestawy dla typowych przypadków', () => {
  assert.deepEqual(G.availableActions('setter', 2), ['serve', 'receive', 'set', 'attack', 'block', 'dig']);
  assert.deepEqual(G.availableActions('setter', 5), ['serve', 'receive', 'set', 'attack', 'dig']);
  assert.deepEqual(G.availableActions('outside', 3), ['serve', 'receive', 'attack', 'block', 'dig']);
  assert.deepEqual(G.availableActions('outside', 0), ['serve', 'receive', 'attack', 'dig']);
  assert.deepEqual(G.availableActions('libero', 5), ['serve', 'receive', 'attack', 'dig']);
});
