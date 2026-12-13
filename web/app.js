import * as api from './api.js';
import * as G from './game.js';

// ====================================================================== pomocnicze

const $app = document.getElementById('app');
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, suffix = '') => (v == null ? '–' : String(Math.round(Number(v) * 10) / 10).replace('.', ',') + suffix);

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* brak trwałości, ale aplikacja działa */
    }
  },
};

// ====================================================================== stan

const ui = {
  tab: 'stats',
  statsTab: 'season',
  statsMatch: null,
  user: null,
  isScout: store.get('vs_scout', false),
  players: store.get('vs_players', []),
  matches: store.get('vs_matches', []),
  stats: store.get('vs_stats', []),
  roleStats: store.get('vs_rolestats', []),
  live: store.get('vs_live', { phase: 'none' }),
  undo: store.get('vs_undo', []),
  sel: null, // wybrany zawodnik (id)
  selAction: null, // wybrany typ akcji
  subMode: false,
  roleMode: false, // tryb zmiany roli zawodnika na boisku
  subIdx: null,
  modal: null,
  loading: false,
};

const P = (id) => ui.players.find((p) => p.id === id);
// Zawodnik może mieć kilka ról (p.roles); p.role to rola główna (domyślna).
const rolesOf = (p) => (p?.roles?.length ? p.roles : p ? [p.role] : []);
const roleLabels = (p) => rolesOf(p).map((r) => G.ROLE_LABEL[r] ?? r).join(' · ');
// Rola, w której zawodnik gra W TYM MECZU (wybrana przez wpisującego), a gdy jej nie ma, rola główna.
const rolePlayed = (id) => ui.live?.roles?.[id] ?? P(id)?.role;
const isLibero = (id) => rolePlayed(id) === 'libero';
const roleOf = rolePlayed;
// Jeśli drużyna ma dokładnie jedno aktywne libero, wybieramy je domyślnie.
const defaultLibero = () => {
  const l = ui.players.filter((p) => p.active && p.role === 'libero');
  return l.length === 1 ? l[0].id : null;
};
const persistLive = () => {
  store.set('vs_live', ui.live);
  store.set('vs_undo', ui.undo.slice(-60));
};

// Powiadomienia mają własny kontener poza #app: nie przerysowują strony,
// więc nie kasują tego, co ktoś właśnie wpisuje w formularzu.
const toastRoot = document.getElementById('toast-root');
let toastTimer;
function toast(msg, kind = '') {
  toastRoot.innerHTML = `<div class="toast ${kind}" role="status">${esc(msg)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastRoot.innerHTML = '';
  }, 5000);
}

// ====================================================================== widoki: ogólne

function header() {
  return `<header class="top">
    <div class="brand"><span class="ball" aria-hidden="true"></span>VolleyStat</div>
    <button id="badge" class="badge" data-act="syncinfo" type="button"></button>
    <button class="ghost" data-act="account" type="button">${ui.user ? 'Wyloguj' : 'Zaloguj'}</button>
  </header>
  ${api.configured ? '' : '<div class="banner bad">Uzupełnij adres projektu Supabase w <code>web/config.js</code>.</div>'}`;
}

function nav() {
  const tabs = [['stats', 'Statystyki'], ['matches', 'Mecze']];
  if (ui.isScout) tabs.push(['live', 'Wpisuj'], ['team', 'Drużyna']);
  return `<nav class="tabs">${tabs
    .map(([id, label]) => `<button type="button" class="${ui.tab === id ? 'on' : ''}" data-act="tab" data-v="${id}">${label}${id === 'live' && ui.live.phase === 'live' ? ' <i class="dot"></i>' : ''}</button>`)
    .join('')}</nav>`;
}

function view() {
  switch (ui.tab) {
    case 'stats': return statsView();
    case 'matches': return matchesView();
    case 'live': return ui.isScout ? liveView() : loginPrompt();
    case 'team': return ui.isScout ? teamView() : loginPrompt();
    default: return '';
  }
}

const loginPrompt = () =>
  `<section class="card center"><p>Wpisywanie statystyk jest dostępne po zalogowaniu.</p><button class="primary" data-act="account" type="button">Zaloguj</button></section>`;

// ====================================================================== statystyki

const COLS = [
  ['Zagrywka', [['n', (r) => r.serve_n], ['śr', (r) => num(r.serve_avg)], ['as', (r) => r.serve_ace], ['bł', (r) => r.serve_err]]],
  ['Przyjęcie', [['n', (r) => r.rec_n], ['śr', (r) => num(r.rec_avg)], ['ideal.', (r) => num(r.rec_perfect_pct, '%')]]],
  ['Wystawa', [['n', (r) => r.set_n], ['śr', (r) => num(r.set_avg)]]],
  ['Atak', [['n', (r) => r.att_n], ['skut.', (r) => num(r.att_kill_pct, '%')], ['efekt.', (r) => num(r.att_efficiency, '%')]]],
  ['Blok', [['pkt', (r) => r.blk_kill]]],
  ['Obrona', [['n', (r) => r.dig_n], ['śr', (r) => num(r.dig_avg)]]],
];

function statsTable(rows) {
  if (!rows.length) return '<p class="empty">Brak danych. Wpisz pierwszy mecz.</p>';
  const sorted = [...rows].sort((a, b) => a.player_name.localeCompare(b.player_name, 'pl'));
  const head1 = COLS.map(([g, cs]) => `<th colspan="${cs.length}">${g}</th>`).join('');
  const head2 = COLS.flatMap(([, cs]) => cs.map(([l]) => `<th class="sub">${l}</th>`)).join('');
  const body = sorted
    .map((r) => `<tr><th class="stick">${esc(r.player_name)}</th>${COLS.flatMap(([, cs]) => cs.map(([, f]) => `<td>${f(r)}</td>`)).join('')}</tr>`)
    .join('');
  return `<div class="tablewrap"><table class="stats"><thead><tr><th rowspan="2" class="stick">Zawodnik</th>${head1}</tr><tr>${head2}</tr></thead><tbody>${body}</tbody></table></div>
  <p class="note">Skuteczność ataku = punkty / wszystkie ataki. Efektywność = (punkty − błędy − zablokowane) / wszystkie ataki. Średnie z oceny 0–3.</p>`;
}

const PRESSURE_METRICS = [
  ['Atak skut.', 'att_kill_pct', 'att_n', '%'],
  ['Atak efekt.', 'att_efficiency', 'att_n', '%'],
  ['Przyjęcie śr.', 'rec_avg', 'rec_n', ''],
  ['Zagrywka śr.', 'serve_avg', 'serve_n', ''],
];

function pressureTable() {
  const rows = ui.stats.filter((r) => r.scope === 'situation');
  if (!rows.length) {
    return '<p class="empty">Brak danych. Jeśli wpisałeś już mecze, uruchom w Supabase <code>db/005_pressure_relaxed.sql</code>.</p>';
  }
  const byPlayer = new Map();
  for (const r of rows) {
    if (!byPlayer.has(r.player_id)) byPlayer.set(r.player_id, { name: r.player_name });
    byPlayer.get(r.player_id)[r.situation] = r;
  }
  const players = [...byPlayer.values()].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  const head1 = PRESSURE_METRICS.map(([l]) => `<th colspan="3">${l}</th>`).join('');
  const head2 = PRESSURE_METRICS.map(() => '<th class="sub">rozluźn.</th><th class="sub">presja</th><th class="sub">Δ</th>').join('');
  const body = players
    .map((p) => {
      const cells = PRESSURE_METRICS.map(([, key, nKey, suf]) => {
        const a = p.relaxed?.[key];
        const b = p.pressure?.[key];
        const na = p.relaxed?.[nKey] ?? 0;
        const nb = p.pressure?.[nKey] ?? 0;
        const delta = a != null && b != null ? Number(b) - Number(a) : null;
        const cls = delta == null ? '' : delta > 0 ? 'good' : delta < 0 ? 'bad' : '';
        const lowA = na < 5 ? 'low' : '';
        const lowB = nb < 5 ? 'low' : '';
        const lowD = na < 5 || nb < 5 ? ' low' : '';
        return `<td class="${lowA}">${num(a, suf)} <small>n=${na}</small></td><td class="${lowB}">${num(b, suf)} <small>n=${nb}</small></td><td class="${cls}${lowD}">${delta == null ? '–' : (delta > 0 ? '+' : '') + num(delta, suf)}</td>`;
      }).join('');
      return `<tr><th class="stick">${esc(p.name)}</th>${cells}</tr>`;
    })
    .join('');
  return `<div class="tablewrap"><table class="stats"><thead><tr><th rowspan="2" class="stick">Zawodnik</th>${head1}</tr><tr>${head2}</tr></thead><tbody>${body}</tbody></table></div>
  <p class="note"><b>Presja</b>: przeciwnik ma co najmniej 3 punkty więcej niż my. <b>Rozluźnienie</b>: my mamy co najmniej 3 punkty więcej niż przeciwnik. Wynik różniący się o 0–2 punkty (w obie strony) nie wchodzi do żadnej z tych kolumn, ale liczy się w zakładce Sezon. Δ = presja − rozluźnienie. Przy małym <i>n</i> (poniżej 5) wynik jest tylko orientacyjny, dlatego jest wyszarzony.</p>`;
}

function roleStatsTable() {
  const rows = [...ui.roleStats].sort(
    (a, b) => a.player_name.localeCompare(b.player_name, 'pl') || String(a.role_played).localeCompare(String(b.role_played), 'pl')
  );
  if (!rows.length) return '<p class="empty">Brak danych o rolach. Pojawią się po wpisaniu meczu (i uruchomieniu migracji <code>db/004_multi_roles.sql</code>).</p>';
  const body = rows
    .map(
      (r) => `<tr><th class="stick">${esc(r.player_name)}</th><td class="rolecell">${esc(G.ROLE_LABEL[r.role_played] ?? r.role_played)}</td><td>${r.matches}</td>
      <td>${r.att_n}</td><td>${num(r.att_kill_pct, '%')}</td><td>${r.rec_n}</td><td>${num(r.rec_avg)}</td><td>${r.serve_n}</td><td>${num(r.serve_avg)}</td>
      <td>${r.set_n}</td><td>${num(r.set_avg)}</td><td>${r.dig_n}</td><td>${num(r.dig_avg)}</td><td>${r.blk_kill}</td></tr>`
    )
    .join('');
  return `<div class="tablewrap"><table class="stats"><thead>
    <tr><th rowspan="2" class="stick">Zawodnik</th><th rowspan="2">Rola</th><th rowspan="2">Mecze</th><th colspan="2">Atak</th><th colspan="2">Przyjęcie</th><th colspan="2">Zagrywka</th><th colspan="2">Wystawa</th><th colspan="2">Obrona</th><th>Blok</th></tr>
    <tr><th class="sub">n</th><th class="sub">skut.</th><th class="sub">n</th><th class="sub">śr</th><th class="sub">n</th><th class="sub">śr</th><th class="sub">n</th><th class="sub">śr</th><th class="sub">n</th><th class="sub">śr</th><th class="sub">pkt</th></tr>
    </thead><tbody>${body}</tbody></table></div>
    <p class="note">Statystyki tej samej osoby osobno dla każdej roli, w której grała w meczu. Starsze mecze (sprzed wprowadzenia ról) liczą się jako rola główna zawodnika.</p>`;
}

function statsView() {
  const sub = [['season', 'Sezon'], ['pressure', 'Presja'], ['roles', 'Role'], ['match', 'Mecz']];
  let body;
  if (ui.statsTab === 'season') {
    body = statsTable(ui.stats.filter((r) => r.scope === 'overall'));
  } else if (ui.statsTab === 'pressure') {
    body = pressureTable();
  } else if (ui.statsTab === 'roles') {
    body = roleStatsTable();
  } else {
    const id = ui.statsMatch ?? ui.matches[0]?.match_id;
    const opts = ui.matches
      .map((m) => `<option value="${m.match_id}" ${m.match_id === id ? 'selected' : ''}>${esc(m.name)} · ${esc(m.played_on)}</option>`)
      .join('');
    body = ui.matches.length
      ? `<select class="select" data-act="statsmatch">${opts}</select>${statsTable(ui.stats.filter((r) => r.scope === 'match' && r.match_id === id))}`
      : '<p class="empty">Brak meczów.</p>';
  }
  return `<div class="subtabs">${sub.map(([id, l]) => `<button type="button" class="${ui.statsTab === id ? 'on' : ''}" data-act="substats" data-v="${id}">${l}</button>`).join('')}
    <button type="button" class="ghost refresh" data-act="refresh">${ui.loading ? '…' : 'Odśwież'}</button></div>${body}`;
}

function matchesView() {
  if (!ui.matches.length) return `<p class="empty">Brak meczów.</p><div class="center"><button class="ghost" data-act="refresh" type="button">Odśwież</button></div>`;
  return `<ul class="list">${ui.matches
    .map(
      (m) => `<li><button type="button" class="row" data-act="openmatch" data-id="${m.match_id}">
        <span class="grow"><b>${esc(m.name)}</b><small>${esc(m.played_on)}${m.set_scores ? ' · ' + esc(m.set_scores) : ''}</small></span>
        <span class="result ${m.sets_us > m.sets_them ? 'win' : m.sets_us < m.sets_them ? 'loss' : ''}">${m.sets_us}:${m.sets_them}</span>
      </button></li>`
    )
    .join('')}</ul>`;
}

// ====================================================================== drużyna

function teamView() {
  const rows = ui.players
    .map(
      (p) => `<li class="row ${p.active ? '' : 'off'}">
      <span class="num">${p.jersey_number ?? ''}</span>
      <span class="grow"><b>${esc(p.name)}</b><small>${rolesOf(p).map((r) => (r === p.role && rolesOf(p).length > 1 ? `<b>${G.ROLE_LABEL[r]}</b>` : G.ROLE_LABEL[r])).join(' · ')}</small></span>
      <button type="button" class="ghost" data-act="editroles" data-id="${p.id}">Role</button>
      <button type="button" class="ghost" data-act="toggleplayer" data-id="${p.id}">${p.active ? 'Ukryj' : 'Przywróć'}</button></li>`
    )
    .join('');
  return `<section class="card"><h2>Dodaj zawodnika</h2>
    <form data-form="addplayer" class="form">
      <input name="name" placeholder="Imię i nazwisko" required autocomplete="off">
      <input name="jersey" type="number" inputmode="numeric" min="0" max="99" placeholder="Numer">
      <label class="lbl">Rola główna (domyślna w meczu)</label>
      <select name="role">${roleOptions('outside')}</select>
      <label class="lbl">Gra też jako (opcjonalnie)</label>
      <div class="chkgrid">${roleChecks()}</div>
      <button class="primary" type="submit">Dodaj</button>
    </form></section>
    <ul class="list">${rows || '<li class="empty">Brak zawodników.</li>'}</ul>
    <p class="note">Zawodnik może mieć kilka ról: rola główna jest domyślna, a w meczu wybierasz, w której gra (przy składzie, zmianie i przyciskiem „Rola”). Zawodnika z zapisanymi akcjami nie da się usunąć, można go tylko ukryć.</p>`;
}

// ====================================================================== wpisywanie meczu

function liveView() {
  const L = ui.live;
  switch (L.phase) {
    case 'setup': return setupView();
    case 'live': return courtView();
    case 'setover':
    case 'matchover': return overView();
    default: return startView();
  }
}

function startView() {
  const today = new Date().toISOString().slice(0, 10);
  const recent = ui.matches.slice(0, 6);
  return `<section class="card"><h2>Nowy mecz</h2>
    <form data-form="newmatch" class="form">
      <input name="name" placeholder="Nazwa meczu, np. Rywal X, liga" required autocomplete="off">
      <input name="date" type="date" value="${today}" required>
      <select name="best_of"><option value="5">Do 3 wygranych setów</option><option value="3">Do 2 wygranych setów</option></select>
      <button class="primary" type="submit">Utwórz i ustaw skład</button>
    </form></section>
    ${recent.length ? `<section class="card"><h2>Wznów mecz</h2><p class="note">Przejmij wpisywanie rozpoczętego meczu (np. po zmianie osoby).</p><ul class="list flat">${recent
      .map((m) => `<li><button type="button" class="row" data-act="resume" data-id="${m.match_id}"><span class="grow"><b>${esc(m.name)}</b><small>${esc(m.played_on)}${m.set_scores ? ' · ' + esc(m.set_scores) : ''}</small></span><span class="chev">›</span></button></li>`)
      .join('')}</ul></section>` : ''}`;
}

function slotBtn(i, opts) {
  const id = opts.ids[i];
  const p = P(id);
  const cls = ['pl', opts.sel === id && id != null ? 'sel' : '', opts.serving && i === 0 ? 'srv' : '', !p ? 'empty' : ''].join(' ');
  const act = opts.act;
  if (!p) return `<button type="button" class="${cls}" data-act="${act}" data-i="${i}"><span class="pos">${i + 1}</span><span class="nm">wybierz</span></button>`;
  return `<button type="button" class="${cls}" data-act="${act}" data-i="${i}">
    <span class="pos">${i + 1}</span>${opts.serving && i === 0 ? '<span class="ballmark" title="zagrywa"></span>' : ''}
    <span class="num">${p.jersey_number ?? ''}</span><span class="nm">${esc(p.name)}</span><span class="role">${G.ROLE_SHORT[rolePlayed(id)] ?? ''}</span></button>`;
}

// układ boiska: góra = pierwsza linia (4 3 2), dół = druga linia (5 6 1)
const courtGrid = (opts) =>
  `<div class="court"><div class="net">siatka</div><div class="row3">${[3, 2, 1].map((i) => slotBtn(i, opts)).join('')}</div><div class="row3">${[4, 5, 0].map((i) => slotBtn(i, opts)).join('')}</div></div>`;

// Kafelek libero: zawsze widoczny pod boiskiem (lub w ustawianiu składu).
function liberoTile(mode) {
  const L = ui.live;
  const p = P(L.libero);
  if (mode === 'setup') {
    return `<button type="button" class="libero ${p ? 'on' : 'off'}" data-act="setuplibero">
      ${p ? `<span class="num">${p.jersey_number ?? ''}</span><span class="txt"><span class="nm">${esc(p.name)}</span><small>libero · kliknij, żeby zmienić</small></span>`
          : '<span class="nm">Wybierz libero (opcjonalnie)</span>'}</button>`;
  }
  if (!p) return '';
  const idx = L.court.indexOf(L.libero);
  const on = idx >= 0;
  const replaced = on ? P(L.liberoFor?.[L.libero])?.name : null;
  const state = on ? `na boisku · poz. ${idx + 1}${replaced ? ' · za ' + esc(replaced) : ''}` : 'na ławce';
  return `<button type="button" class="libero ${on ? 'on' : 'off'} ${ui.sel === L.libero ? 'sel' : ''}" data-act="picklibero">
    <span class="num">${p.jersey_number ?? ''}</span><span class="txt"><span class="nm">${esc(p.name)}</span><small>${state}</small></span><span class="role">L</span></button>`;
}

function setupView() {
  const L = ui.live;
  const ok = L.setupCourt.every((x) => x != null);
  return `<section class="card"><h2>Set ${L.setNo}: skład startowy</h2>
    <p class="note">${esc(L.matchName)}. Kliknij pozycję i wybierz zawodnika (bez libero, libero wybierasz poniżej). Pozycja 1 zagrywa. Libero wejdzie samo za środkowego w obronie.</p>
    ${courtGrid({ ids: L.setupCourt, act: 'setupslot' })}
    ${liberoTile('setup')}
    <label class="check"><input type="checkbox" id="serveFirst" ${L.setupServe ? 'checked' : ''} data-act="setupserve"> Zaczynamy zagrywką</label>
    <button class="primary big" type="button" data-act="startset" ${ok ? '' : 'disabled'}>Start seta ${L.setNo}</button>
    <button class="ghost" type="button" data-act="closematch">Porzuć wpisywanie</button></section>`;
}

function suggest() {
  const L = ui.live;
  const last = L.actions[L.actions.length - 1];
  if (!last) return L.weServe ? 'serve' : 'receive';
  return { serve: 'dig', receive: 'set', dig: 'set', set: 'attack', attack: 'dig', block: 'dig' }[last.type];
}

function actionLabel(a) {
  const def = G.ACTIONS[a.type];
  const val = def.kind === 'rating' ? a.rating : a.result;
  const lab = def.opts.find((o) => o[0] === val)?.[1] ?? '';
  return `${esc(P(a.player_id)?.name ?? '?')} · ${def.label}: <b>${esc(lab)}</b>`;
}

function actionPanel() {
  if (ui.roleMode) {
    return `<div class="panel"><p>Zmiana roli: kliknij zawodnika na boisku, któremu chcesz zmienić rolę.</p><button class="ghost" type="button" data-act="roletoggle">Anuluj</button></div>`;
  }
  if (ui.subMode) {
    return `<div class="panel"><p>Zmiana: kliknij zawodnika na boisku, którego chcesz zmienić.</p><button class="ghost" type="button" data-act="subcancel">Anuluj</button></div>`;
  }
  if (!ui.sel) return `<div class="panel hint">Kliknij zawodnika, który wykonał akcję</div>`;
  const p = P(ui.sel);
  if (!ui.selAction) {
    const sug = suggest();
    const list = G.availableActions(rolePlayed(ui.sel), ui.live.court.indexOf(ui.sel));
    return `<div class="panel"><div class="who">${esc(p?.name)}</div><div class="${list.length === 4 ? 'grid2' : 'grid3'}">${list
      .map((a) => `<button type="button" class="act ${a === sug ? 'sug' : ''}" data-act="action" data-a="${a}">${G.ACTIONS[a].label}</button>`)
      .join('')}</div></div>`;
  }
  const def = G.ACTIONS[ui.selAction];
  return `<div class="panel"><div class="who">${esc(p?.name)} · ${def.label} <button type="button" class="ghost sm" data-act="back">zmień</button></div>
    <div class="grid${def.opts.length === 3 ? '3' : '4'}">${def.opts
      .map(([v, l]) => `<button type="button" class="rate r-${v}" data-act="rate" data-v="${v}">${def.kind === 'rating' ? `<b>${v}</b>` : ''}<span>${l}</span></button>`)
      .join('')}</div></div>`;
}

function courtView() {
  const L = ui.live;
  const sit = G.situation(L.scoreUs, L.scoreThem);
  const libFront = G.liberoInFront(L, isLibero);
  return `<div class="score">
      <div class="side ${L.weServe ? 'srv' : ''}"><small>MY${L.weServe ? ' · zagrywka' : ''}</small><b>${L.scoreUs}</b></div>
      <div class="mid"><span>Set ${L.setNo}</span><small>sety ${L.setsUs}:${L.setsThem}</small>${sit === 'pressure' ? '<em class="chip">presja</em>' : sit === 'relaxed' ? '<em class="chip relaxed">rozluźnienie</em>' : ''}</div>
      <div class="side ${L.weServe ? '' : 'srv'}"><small>RYWAL${L.weServe ? '' : ' · zagrywka'}</small><b>${L.scoreThem}</b></div>
    </div>
    ${libFront ? '<div class="banner bad">Libero stoi w pierwszej linii. Zrób zmianę.</div>' : ''}
    <div class="tools">
      <button type="button" class="ghost" data-act="undo" ${ui.undo.length ? '' : 'disabled'}>↶ Cofnij</button>
      <button type="button" class="ghost ${ui.subMode ? 'on' : ''}" data-act="subtoggle">⇄ Zmiana</button>
      <button type="button" class="ghost ${ui.roleMode ? 'on' : ''}" data-act="roletoggle">Rola</button>
      <button type="button" class="ghost" data-act="menu">⋯</button>
    </div>
    ${courtGrid({ ids: L.court, sel: ui.sel, serving: L.weServe, act: 'pick' })}
    ${liberoTile('live')}
    ${actionPanel()}
    <div class="log">${L.actions.length ? L.actions.slice(-3).map((a) => `<div>${actionLabel(a)}</div>`).join('') : '<div class="muted">Wymiana nr ' + L.rallyNo + ': brak akcji</div>'}</div>
    <div class="endbar">
      <button type="button" class="end us" data-act="endpt" data-w="us">Punkt nasz</button>
      <button type="button" class="end them" data-act="endpt" data-w="them">Punkt rywala</button>
    </div>`;
}

function overView() {
  const L = ui.live;
  const done = L.phase === 'matchover';
  const w = L.lastSet.us > L.lastSet.them;
  return `<section class="card center"><h2>${done ? 'Koniec meczu' : 'Koniec seta ' + L.lastSet.no}</h2>
    <p class="bigscore ${w ? 'win' : 'loss'}">${L.lastSet.us}:${L.lastSet.them}</p>
    <p>Sety: <b>${L.setsUs}:${L.setsThem}</b></p>
    ${done ? '<button class="primary big" type="button" data-act="closematch">Zamknij mecz</button>' : '<button class="primary big" type="button" data-act="nextset">Następny set</button>'}
    <button class="ghost" type="button" data-act="undo" ${ui.undo.length ? '' : 'disabled'}>↶ Cofnij ostatni punkt</button></section>`;
}

// ====================================================================== okna

function modalHtml() {
  const m = ui.modal;
  if (!m) return '';
  let inner = '';
  switch (m.type) {
    case 'login':
      inner = `<h3>Logowanie</h3><form data-form="login" class="form">
        <input name="email" type="email" placeholder="E-mail" required autocomplete="username">
        <input name="password" type="password" placeholder="Hasło" required autocomplete="current-password">
        <button class="primary" type="submit">Zaloguj</button></form>`;
      break;
    case 'slot': {
      // własny slot nie liczy się jako zajęty: można wybrać tego samego zawodnika ponownie i zmienić mu rolę
      const used = new Set(ui.live.setupCourt.filter((_, i) => i !== m.i));
      const avail = ui.players.filter(
        (p) => p.active && p.id !== ui.live.libero && rolesOf(p).some((r) => r !== 'libero') && !used.has(p.id)
      );
      inner = `<h3>Pozycja ${m.i + 1}</h3>${playerPick(avail, 'slotpick')}`;
      break;
    }
    case 'liberopick': {
      const inLineup = new Set(ui.live.setupCourt);
      const list = ui.players.filter((p) => p.active && rolesOf(p).includes('libero') && !inLineup.has(p.id));
      inner = `<h3>Libero</h3>${playerPick(list, 'liberopick')}<div class="stack"><button type="button" class="act" data-act="liberopick" data-id="">Bez libero</button></div>`;
      break;
    }
    case 'rolepick': {
      const p = P(m.id);
      inner = `<h3>${esc(p?.name)}: w jakiej roli gra?</h3><div class="stack">${m.candidates
        .map((r) => `<button type="button" class="act ${r === m.current ? 'sug' : ''}" data-act="rolechosen" data-role="${r}">${G.ROLE_LABEL[r]}${r === p?.role ? ' <small>(główna)</small>' : ''}</button>`)
        .join('')}</div>`;
      break;
    }
    case 'editroles': {
      const p = P(m.id);
      const have = new Set(rolesOf(p));
      inner = `<h3>Role: ${esc(p?.name)}</h3><form data-form="editroles" class="form">
        <input type="hidden" name="id" value="${p?.id}">
        <label class="lbl">Rola główna (domyślna w meczu)</label>
        <select name="role">${roleOptions(p?.role)}</select>
        <label class="lbl">Gra też jako</label>
        <div class="chkgrid">${roleChecks(have)}</div>
        <button class="primary" type="submit">Zapisz</button></form>`;
      break;
    }
    case 'bench': {
      const on = new Set(ui.live.court);
      const avail = ui.players.filter((p) => p.active && !on.has(p.id));
      inner = `<h3>Za: ${esc(P(ui.live.court[ui.subIdx])?.name)} (poz. ${ui.subIdx + 1})</h3>${playerPick(avail, 'benchpick')}`;
      break;
    }
    case 'end': {
      const list = m.w === 'us' ? G.REASONS_US : G.REASONS_THEM;
      inner = `<h3>${m.w === 'us' ? 'Punkt dla nas' : 'Punkt dla rywala'}: jak?</h3><div class="stack">${list
        .map(([k, l]) => `<button type="button" class="act" data-act="endreason" data-w="${m.w}" data-v="${k}">${l}</button>`)
        .join('')}</div>`;
      break;
    }
    case 'menu':
      inner = `<h3>Menu meczu</h3><div class="stack">
        <button type="button" class="act" data-act="closematch">Zakończ wpisywanie tego meczu</button>
        ${ui.live.libero != null ? `<button type="button" class="act" data-act="toggleliberoauto">Libero wchodzi samo za środkowego: <b>${ui.live.liberoAuto === false ? 'NIE' : 'TAK'}</b></button>` : ''}
        <button type="button" class="act" data-act="reloadplayers">Odśwież listę zawodników</button></div>
        <p class="note">Zapisane wymiany zostają w bazie. Mecz można wznowić z listy „Wznów mecz”.</p>`;
      break;
    case 'sync': {
      const st = api.syncStatus();
      inner = `<h3>Synchronizacja</h3><p>Do wysłania: <b>${st.pending}</b> ${st.pending ? '(zostaną wysłane, gdy będzie zasięg)' : ''}</p>
        ${st.error ? `<p class="errtxt">Ostatni błąd: ${esc(st.error)}</p>` : ''}
        <div class="stack"><button type="button" class="act" data-act="retry">Spróbuj teraz</button>
        ${st.error && st.pending ? '<button type="button" class="act danger" data-act="dropfirst">Porzuć blokujący wpis</button>' : ''}</div>`;
      break;
    }
    default:
      return '';
  }
  return `<div class="overlay" data-act="closemodal"><div class="sheet" data-stop>${inner}<button class="ghost close" type="button" data-act="closemodal">Zamknij</button></div></div>`;
}

const roleOptions = (sel) =>
  Object.entries(G.ROLE_LABEL).map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${l}</option>`).join('');
const roleChecks = (have = new Set()) =>
  Object.entries(G.ROLE_LABEL)
    .map(([k, l]) => `<label class="chk"><input type="checkbox" name="also" value="${k}" ${have.has(k) ? 'checked' : ''}> ${l}</label>`)
    .join('');

const playerPick = (list, act) =>
  list.length
    ? `<div class="stack">${list
        .map((p) => `<button type="button" class="act pick" data-act="${act}" data-id="${p.id}"><span class="num">${p.jersey_number ?? ''}</span>${esc(p.name)} <small>${roleLabels(p)}</small></button>`)
        .join('')}</div>`
    : '<p class="empty">Brak dostępnych zawodników. Dodaj ich w zakładce Drużyna.</p>';

// ====================================================================== render

function render() {
  const y = window.scrollY;
  $app.innerHTML = `${header()}${nav()}<main>${view()}</main>${modalHtml()}`;
  updateBadge();
  window.scrollTo(0, y);
}

function updateBadge() {
  const el = document.getElementById('badge');
  if (!el) return;
  const s = api.syncStatus();
  el.className = 'badge' + (s.error ? ' err' : s.pending ? ' wait' : ' ok');
  el.textContent = s.error ? '⚠ błąd zapisu' : s.pending ? `⏳ do wysłania: ${s.pending}` : '✓ zapisane';
}
api.onSync(() => {
  updateBadge();
  if (ui.modal?.type === 'sync') render();
});

// ====================================================================== akcje: dane

async function refreshData(quiet = false) {
  ui.loading = true;
  if (!quiet) render();
  try {
    const [players, matches, stats] = await Promise.all([api.listPlayers(), api.listMatches(), api.listStats()]);
    ui.players = players;
    ui.matches = matches;
    ui.stats = stats;
    store.set('vs_players', players);
    store.set('vs_matches', matches);
    store.set('vs_stats', stats);
    try {
      ui.roleStats = await api.listRoleStats();
      store.set('vs_rolestats', ui.roleStats);
    } catch {
      /* widok role_stats powstaje w migracji 004; bez niej reszta aplikacji działa normalnie */
    }
  } catch (e) {
    if (!quiet) toast('Brak połączenia: pokazuję ostatnie zapisane dane', 'bad');
  } finally {
    ui.loading = false;
    render();
  }
}

// Zwraca true, jeśli udało się sprawdzić uprawnienia (albo nikt nie jest zalogowany).
async function refreshScout() {
  if (!ui.user) {
    ui.isScout = false;
    store.set('vs_scout', false);
    return true;
  }
  try {
    ui.isScout = await api.withTimeout(api.amScout(), 8000, 'sprawdzanie uprawnień');
    store.set('vs_scout', ui.isScout);
    return true;
  } catch {
    return false; /* offline lub brak odpowiedzi: zostaje ostatnia znana wartość */
  }
}

// ====================================================================== akcje: mecz

// Zapisuje kopię stanu PRZED zmianą (do cofania), wykonuje zmianę, zapisuje i rysuje.
function mutate(fn, closes = null) {
  ui.undo.push({ state: structuredClone(ui.live), closes });
  if (ui.undo.length > 60) ui.undo.shift();
  fn();
  ui.sel = null;
  ui.selAction = null;
  persistLive();
  render();
}

function applyFinish(winner, reason) {
  const { state, payload } = G.finishRally(ui.live, winner, reason, roleOf);
  ui.live = state;
  api.enqueueSave(payload);
}

function logAction(type, val) {
  const L = ui.live;
  const def = G.ACTIONS[type];
  const a = { player_id: ui.sel, type };
  if (def.kind === 'rating') a.rating = Number(val);
  else a.result = val;
  const end = G.autoEnd(type, a.rating, a.result);
  mutate(() => {
    L.actions.push(a);
    if (end) applyFinish(end.winner, end.reason);
  }, end ? G.keyOf(L) : null);
}

function undo() {
  const e = ui.undo.pop();
  if (!e) return;
  ui.live = e.state;
  ui.sel = null;
  ui.selAction = null;
  ui.subMode = false;
  ui.roleMode = false;
  if (e.closes) api.cancelRally(e.closes);
  persistLive();
  render();
}

async function startNewMatch(f) {
  try {
    const m = await api.createMatch({ name: f.get('name').trim(), played_on: f.get('date'), best_of: Number(f.get('best_of')) });
    ui.live = G.startMatch(m);
    ui.live.libero = defaultLibero();
    ui.undo = [];
    persistLive();
    refreshData(true);
    render();
  } catch (e) {
    toast('Nie udało się utworzyć meczu (czy jest internet?): ' + (e.message || e), 'bad');
  }
}

async function resume(id) {
  try {
    await api.flush(); // najpierw wyślij własne zaległości, żeby stan z bazy był pełny
    const [match, rows] = await Promise.all([api.getMatch(id), api.listRallies(id)]);
    ui.live = G.reconstruct(match, rows, roleOf);
    if (ui.live.libero == null) ui.live.libero = defaultLibero();
    ui.undo = [];
    persistLive();
    render();
  } catch (e) {
    toast('Nie udało się wczytać meczu: ' + (e.message || e), 'bad');
  }
}

// Wchodzi zawodnik na pozycję idx w wybranej roli (libero nie może stać w pierwszej linii).
function completeSub(id, role, idx) {
  ui.modal = null;
  if (role === 'libero' && [1, 2, 3].includes(idx)) {
    render();
    toast('Libero nie może stać w pierwszej linii (pozycje 2, 3, 4).', 'bad');
    return;
  }
  ui.subMode = false;
  mutate(() => {
    ui.live.roles = { ...ui.live.roles, [id]: role };
    ui.live = G.substitute(ui.live, idx, id, isLibero);
  });
}

// ====================================================================== zdarzenia

const handlers = {
  tab: (d) => {
    ui.tab = d.v;
    render();
    if (d.v === 'stats' || d.v === 'matches') refreshData(true);
  },
  substats: (d) => {
    ui.statsTab = d.v;
    render();
  },
  statsmatch: (d, el) => {
    ui.statsMatch = Number(el.value);
    render();
  },
  openmatch: (d) => {
    ui.statsMatch = Number(d.id);
    ui.statsTab = 'match';
    ui.tab = 'stats';
    render();
  },
  refresh: () => refreshData(),
  account: async () => {
    if (ui.user) {
      await api.signOut();
      ui.user = null;
      await refreshScout();
      if (ui.tab === 'live' || ui.tab === 'team') ui.tab = 'stats';
      render();
    } else {
      ui.modal = { type: 'login' };
      render();
    }
  },
  closemodal: (d, el, e) => {
    if (e.target.closest('[data-stop]') && !e.target.closest('.close')) return;
    ui.modal = null;
    render();
  },
  syncinfo: () => {
    ui.modal = { type: 'sync' };
    render();
  },
  retry: async () => {
    await api.flush();
    render();
  },
  dropfirst: () => {
    api.dropFirst();
    render();
  },
  menu: () => {
    ui.modal = { type: 'menu' };
    render();
  },
  reloadplayers: async () => {
    ui.modal = null;
    await refreshData();
  },

  // ---- skład startowy
  setupslot: (d) => {
    ui.modal = { type: 'slot', i: Number(d.i) };
    render();
  },
  slotpick: (d) => {
    const id = Number(d.id);
    const p = P(id);
    const L = ui.live;
    L.roles = L.roles || {};
    L.setupCourt[ui.modal.i] = id;
    // kilka ról => pytamy, w której gra w tym meczu; jedna => bez pytania
    const candidates = rolesOf(p).filter((r) => r !== 'libero');
    if (candidates.length > 1) {
      ui.modal = { type: 'rolepick', id, candidates, current: L.roles[id] ?? p.role, then: 'setup' };
    } else {
      L.roles[id] = candidates[0];
      ui.modal = null;
    }
    persistLive();
    render();
  },
  rolechosen: (d) => {
    const m = ui.modal;
    if (!m) return;
    if (m.then === 'setup') {
      ui.live.roles = { ...ui.live.roles, [m.id]: d.role };
      ui.modal = null;
      persistLive();
      render();
    } else if (m.then === 'sub') {
      completeSub(m.id, d.role, m.idx);
    } else if (m.then === 'change') {
      ui.modal = null;
      ui.roleMode = false;
      mutate(() => {
        ui.live.roles = { ...ui.live.roles, [m.id]: d.role };
      });
    }
  },
  editroles: (d) => {
    ui.modal = { type: 'editroles', id: Number(d.id) };
    render();
  },
  roletoggle: () => {
    ui.roleMode = !ui.roleMode;
    ui.subMode = false;
    ui.sel = null;
    ui.selAction = null;
    render();
  },
  setuplibero: () => {
    ui.modal = { type: 'liberopick' };
    render();
  },
  liberopick: (d) => {
    ui.live.libero = d.id ? Number(d.id) : null;
    if (ui.live.libero != null) ui.live.roles = { ...ui.live.roles, [ui.live.libero]: 'libero' };
    ui.modal = null;
    persistLive();
    render();
  },
  picklibero: () => {
    const L = ui.live;
    if (ui.subMode || ui.roleMode) return;
    if (!L.court.includes(L.libero)) {
      toast('Libero jest na ławce. Wchodzi, gdy środkowy stanie w obronie (pozycja 5 lub 6). W razie potrzeby użyj „Zmiana”.', 'bad');
      return;
    }
    ui.sel = ui.sel === L.libero ? null : L.libero;
    ui.selAction = null;
    render();
  },
  toggleliberoauto: () => {
    ui.live.liberoAuto = ui.live.liberoAuto === false;
    persistLive();
    render();
  },
  setupserve: (d, el) => {
    ui.live.setupServe = el.checked;
    persistLive();
  },
  startset: () => {
    const L = ui.live;
    L.roles = L.roles || {};
    for (const id of L.setupCourt) if (!L.roles[id]) L.roles[id] = P(id)?.role; // bez wyboru = rola główna
    if (L.libero != null) L.roles[L.libero] = 'libero';
    ui.live = G.startSet(L, L.setupCourt, L.setupServe, roleOf);
    ui.undo = [];
    persistLive();
    render();
  },
  nextset: () => {
    ui.live = G.nextSet(ui.live);
    ui.undo = [];
    persistLive();
    render();
  },
  closematch: () => {
    if (ui.live.phase === 'live' && !confirm('Zakończyć wpisywanie tego meczu? Zapisane wymiany zostają w bazie.')) return;
    ui.live = { phase: 'none' };
    ui.undo = [];
    ui.modal = null;
    persistLive();
    refreshData(true);
    render();
  },
  resume: (d) => resume(Number(d.id)),

  // ---- wpisywanie
  pick: (d) => {
    const i = Number(d.i);
    if (ui.roleMode) {
      const rid = ui.live.court[i];
      const rp = P(rid);
      const cand = rolesOf(rp).filter((r) => r !== 'libero');
      if (rolePlayed(rid) === 'libero') return toast('Libero ma stałą rolę.', 'bad');
      if (cand.length < 2) return toast(`${rp?.name} ma tylko jedną rolę. Kolejne dodasz w zakładce Drużyna.`, 'bad');
      ui.modal = { type: 'rolepick', id: rid, candidates: cand, current: rolePlayed(rid), then: 'change' };
      render();
      return;
    }
    if (ui.subMode) {
      ui.subIdx = i;
      ui.modal = { type: 'bench' };
      render();
      return;
    }
    const id = ui.live.court[i];
    ui.sel = ui.sel === id ? null : id;
    ui.selAction = null;
    render();
  },
  action: (d) => {
    ui.selAction = d.a;
    render();
  },
  back: () => {
    ui.selAction = null;
    render();
  },
  rate: (d) => logAction(ui.selAction, d.v),
  undo,
  subtoggle: () => {
    ui.subMode = !ui.subMode;
    ui.roleMode = false;
    ui.sel = null;
    ui.selAction = null;
    render();
  },
  subcancel: () => {
    ui.subMode = false;
    render();
  },
  benchpick: (d) => {
    const id = Number(d.id);
    const p = P(id);
    const cand = rolesOf(p);
    const idx = ui.subIdx;
    if (cand.length > 1) {
      ui.modal = { type: 'rolepick', id, candidates: cand, current: p.role, then: 'sub', idx };
      render();
    } else {
      completeSub(id, cand[0], idx);
    }
  },
  endpt: (d) => {
    ui.modal = { type: 'end', w: d.w };
    render();
  },
  endreason: (d) => {
    ui.modal = null;
    const key = G.keyOf(ui.live);
    mutate(() => applyFinish(d.w, d.v), key);
  },
};

$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
  const fn = handlers[el.dataset.act];
  if (fn) fn(el.dataset, el, e);
});
$app.addEventListener('change', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.tagName === 'SELECT' || el.type === 'checkbox') handlers[el.dataset.act]?.(el.dataset, el, e);
});
$app.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const f = new FormData(form);
  switch (form.dataset.form) {
    case 'login': {
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = 'Logowanie…';
      const restore = () => {
        btn.disabled = false;
        btn.textContent = 'Zaloguj';
      };
      let res;
      try {
        res = await Promise.race([
          api.signIn(f.get('email'), f.get('password')),
          new Promise((_, rej) => setTimeout(() => rej(new Error('brak odpowiedzi z serwera (sprawdź internet)')), 15000)),
        ]);
      } catch (err) {
        restore();
        return toast('Logowanie nie powiodło się: ' + (err.message || err), 'bad');
      }
      if (res.error) {
        restore();
        return toast('Logowanie nie powiodło się: ' + res.error.message, 'bad');
      }
      // Użytkownika bierzemy prosto z odpowiedzi logowania (bez kolejnych zapytań),
      // zamykamy okno od razu, a uprawnienia sprawdzamy już z limitem czasu.
      ui.modal = null;
      ui.user = res.data?.session?.user ?? res.data?.user ?? null;
      render();
      const checked = await refreshScout();
      if (!checked) toast('Zalogowano, ale serwer nie odpowiedział na sprawdzenie uprawnień. Odśwież stronę.', 'bad');
      else if (!ui.isScout) toast('Zalogowano, ale to konto nie ma uprawnień do wpisywania (brak wpisu w tabeli scouts).', 'bad');
      else ui.tab = 'live';
      render();
      await refreshData(true);
      break;
    }
    case 'newmatch':
      await startNewMatch(f);
      break;
    case 'editroles':
      try {
        const role = f.get('role');
        await api.updatePlayerRoles(Number(f.get('id')), role, [...new Set([role, ...f.getAll('also')])]);
        ui.modal = null;
        await refreshData(true);
      } catch (err) {
        toast('Nie udało się zapisać ról (czy uruchomiono db/004_multi_roles.sql?): ' + (err.message || err), 'bad');
      }
      break;
    case 'addplayer':
      try {
        await api.addPlayer({
          name: f.get('name').trim(),
          jersey_number: f.get('jersey') === '' ? null : Number(f.get('jersey')),
          role: f.get('role'),
          roles: [...new Set([f.get('role'), ...f.getAll('also')])],
        });
        await refreshData(true);
      } catch (err) {
        toast('Nie udało się dodać: ' + (err.message || err), 'bad');
      }
      break;
  }
});
handlers.toggleplayer = async (d) => {
  const p = P(Number(d.id));
  if (!p) return;
  try {
    await api.setPlayerActive(p.id, !p.active);
    await refreshData(true);
  } catch (e) {
    toast('Błąd: ' + (e.message || e), 'bad');
  }
};

// ====================================================================== start

async function init() {
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  api.onAuth(async (user) => {
    ui.user = user;
    await refreshScout();
    render();
  });
  ui.user = await api.withTimeout(api.getUser(), 6000, 'odczyt sesji').catch(() => null);
  await refreshScout();
  if (ui.live.phase !== 'none' && !ui.live.roles) ui.live.roles = {};
  if (ui.live.phase !== 'none' && ui.live.libero === undefined) ui.live.libero = defaultLibero();
  if (ui.isScout && ui.live.phase === 'live') ui.tab = 'live'; // wróć do trwającego meczu po odświeżeniu strony
  render();
  await refreshData(true);
  api.flush();
}
init();
