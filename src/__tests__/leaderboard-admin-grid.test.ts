import { describe, expect, it } from 'vitest';
import { gridChanges, sendsByCell, type GridSend } from '../scripts/leaderboard/admin-grid';

const row = (id: string, patch: Partial<GridSend> = {}): GridSend => ({
  id, customer_id: 'alice', wall: 'W1', grade: 'V2', logged_at: '2026-12-20T08:30:00Z', removed: false, ...patch,
});

describe('leaderboard send grid', () => {
  it('counts all active sends for the selected customer across walls and dates', () => {
    const cells = sendsByCell([
      row('old', { logged_at: '2026-01-01T00:00:00Z' }),
      row('rally', { logged_at: '2026-12-20T08:00:00Z' }),
      row('other-wall', { wall: 'W6', grade: 'V8' }),
      row('removed', { removed: true }),
      row('another-customer', { customer_id: 'bob' }),
    ], 'alice');
    expect(cells.get('W1:V2')?.map(send => send.id)).toEqual(['rally', 'old']);
    expect(cells.get('W6:V8')?.map(send => send.id)).toEqual(['other-wall']);
    expect(sendsByCell([row('a')], '').size).toBe(0);
  });

  it('saves only changes and selects the newest exact records when reducing a count', () => {
    const cells = sendsByCell([
      row('old', { logged_at: '2026-12-20T08:30:00.123100Z' }),
      row('new', { logged_at: '2026-12-20T08:30:00.123900Z' }),
      row('keep', { wall: 'W2', grade: 'V0' }),
    ], 'alice');
    expect(gridChanges(cells, [
      { wall: 'W1', grade: 'V2', count: 1 },
      { wall: 'W2', grade: 'V0', count: 1 },
      { wall: 'W6', grade: 'V8', count: 3 },
    ])).toEqual([
      { wall: 'W1', grade: 'V2', previous: 2, count: 1, remove_ids: ['new'] },
      { wall: 'W6', grade: 'V8', previous: 0, count: 3, remove_ids: [] },
    ]);
  });
});
