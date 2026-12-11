import { RALLY_CATEGORIES, RALLY_DIVISIONS, type RallyCategory, type RallyDivision, type RallyEntry } from '../../lib/xmas-rally-2026';

export const boardMode = new URLSearchParams(location.search).has('board');

type Rankings = Record<RallyCategory, Record<RallyDivision, RallyEntry[]>>;
const groups = Array.from(document.querySelectorAll<HTMLElement>('.rally-group'));
const refreshButton = document.querySelector<HTMLButtonElement>('#refresh-btn')!;
const note = document.querySelector<HTMLElement>('#board-note')!;
const status = document.querySelector<HTMLElement>('#board-status')!;
let loading = false;
let hasData = false;

function validRankings(value: unknown): value is Rankings {
  if (!value || typeof value !== 'object') return false;
  const categories = value as Record<string, Record<string, unknown> | undefined>;
  return RALLY_CATEGORIES.every(category => RALLY_DIVISIONS.every(division => {
    const entries = categories[category]?.[division];
    return Array.isArray(entries) && entries.every(entry =>
      entry && typeof entry.nickname === 'string' &&
      [entry.rank, entry.total, entry.sends, entry.signed].every(Number.isFinite));
  }));
}

function renderEntry(entry: RallyEntry): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'route-row';
  const rank = document.createElement('span');
  rank.className = `rank-tag${entry.rank <= 3 ? ' rank-tag--top' : ''}`;
  rank.setAttribute('aria-label', `Rank ${entry.rank}`);
  rank.textContent = String(entry.rank).padStart(2, '0');
  const main = document.createElement('div');
  main.className = 'row-main';
  const name = document.createElement('div');
  name.className = 'row-name';
  name.textContent = entry.nickname;
  const meta = document.createElement('div');
  meta.className = 'row-meta';
  meta.append(`${entry.sends} send${entry.sends === 1 ? '' : 's'}`);
  if (entry.sends > 0) {
    const mark = document.createElement('span');
    const missing = entry.sends - entry.signed;
    mark.className = missing > 0 ? 'unsigned' : 'signed';
    mark.textContent = missing > 0 ? `${missing} unsigned` : 'signed';
    mark.title = missing > 0 ? `${missing} sends without a staff signature` : 'Every send staff-signed';
    meta.append(mark);
  }
  main.append(name, meta);
  const points = document.createElement('div');
  points.className = 'row-pts';
  points.textContent = entry.total.toLocaleString();
  const unit = document.createElement('small');
  unit.textContent = 'pts';
  points.append(unit);
  row.append(rank, main, points);
  return row;
}

function render(rankings: Rankings) {
  let climbers = 0, sends = 0, points = 0;
  for (const group of groups) {
    const category = group.dataset.category as RallyCategory;
    const division = group.dataset.division as RallyDivision;
    const entries = rankings[category][division];
    const state = group.querySelector<HTMLElement>('.rally-group__state')!;
    const list = group.querySelector<HTMLOListElement>('.rally-list')!;
    state.hidden = entries.length > 0;
    state.textContent = 'No registered climbers with a leaderboard nickname yet.';
    list.replaceChildren(...entries.map(renderEntry));
    climbers += entries.length;
    sends += entries.reduce((sum, entry) => sum + entry.sends, 0);
    points += entries.reduce((sum, entry) => sum + entry.total, 0);
  }
  document.getElementById('stat-climbers')!.textContent = climbers.toLocaleString();
  document.getElementById('stat-sends')!.textContent = sends.toLocaleString();
  document.getElementById('stat-pts')!.textContent = points.toLocaleString();
}

async function loadRankings() {
  if (loading) return;
  loading = true;
  refreshButton.disabled = true;
  note.hidden = true;
  try {
    const response = await fetch('/api/public/xmas-rally-2026');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load the rankings.');
    if (!validRankings(data.rankings)) throw new Error('Invalid rally rankings response.');
    render(data.rankings);
    hasData = true;
    status.textContent = `Live · checked ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (error) {
    console.error('Unable to load Xmas Rally rankings:', error);
    if (hasData) note.hidden = false;
    else for (const group of groups) {
      group.querySelector<HTMLElement>('.rally-group__state')!.textContent = 'Could not load rankings. Try refreshing.';
    }
  } finally {
    loading = false;
    refreshButton.disabled = false;
  }
}

refreshButton.addEventListener('click', loadRankings);
loadRankings();
setInterval(loadRankings, 60_000);

if (boardMode && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  for (const box of document.querySelectorAll<HTMLElement>('.rally-list-wrap')) {
    let phase: 'top' | 'down' | 'bottom' = 'top';
    let since = performance.now(), last = since;
    const step = (now: number) => {
      const max = box.scrollHeight - box.clientHeight;
      if (max <= 2) { box.scrollTop = 0; phase = 'top'; since = now; }
      else if (phase === 'top' && now - since > 5000) phase = 'down';
      else if (phase === 'down') {
        box.scrollTop = Math.min(max, box.scrollTop + 28 * (now - last) / 1000);
        if (box.scrollTop >= max - 1) { phase = 'bottom'; since = now; }
      } else if (phase === 'bottom' && now - since > 5000) {
        box.scrollTop = 0; phase = 'top'; since = now;
      }
      last = now;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}
