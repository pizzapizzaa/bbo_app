import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeBuilder } from './_utils';

const mockFrom = vi.hoisted(() => vi.fn());
const mockAuth = vi.hoisted(() => vi.fn());
vi.mock('../lib/db', () => ({ db: { from: mockFrom } }));
vi.mock('../lib/auth', async (original) => ({
  ...await original<typeof import('../lib/auth')>(),
  authFromRequest: mockAuth,
}));

import { GET as publicBoard } from '../pages/api/public/xmas-rally-2026';
import { GET as participants, POST, DELETE } from '../pages/api/xmas-rally-2026';
import { GET as oldRallyUrl } from '../pages/xmas-rally-2026';
import { combineRallyDivisions, type RallyRankings } from '../lib/xmas-rally-2026';
import { scoreLeaderboardSends } from '../lib/leaderboard-totals';
import { GRADES } from '../lib/leaderboard-grades';

const A = 'aaaa0000-0000-0000-0000-000000000001';
const B = 'bbbb0000-0000-0000-0000-000000000002';
const C = 'cccc0000-0000-0000-0000-000000000003';
const D = 'dddd0000-0000-0000-0000-000000000004';
const request = (method: string, body?: unknown) => ({
  request: new Request('http://localhost/api/xmas-rally-2026', {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }),
}) as any;

beforeEach(() => {
  mockFrom.mockReset();
  mockFrom.mockImplementation(() => makeBuilder());
  mockAuth.mockResolvedValue({ username: 'parttimer', role: 'staff' });
});

describe('Xmas Rally public leaderboard', () => {
  it('uses the rally conversion for every grade, regardless of stored regular leaderboard points', () => {
    const sends = Array.from({ length: 9 }, (_, i) => ({
      customer_id: A, grade: `V${i}`, points: -1, submission_id: i % 2 ? null : 'signed',
    }));
    expect(sends.map(send => scoreLeaderboardSends([send])[0].total))
      .toEqual([10, 20, 40, 60, 80, 120, 160, 200, 260]);
    expect(GRADES.map(grade => grade.pts)).toEqual([10, 20, 40, 60, 80, 120, 160, 200, 260]);
    expect(scoreLeaderboardSends(sends)).toEqual([{ customer_id: A, total: 950, sends: 9, signed: 5 }]);
    expect(() => scoreLeaderboardSends([{ customer_id: A, grade: 'V9', submission_id: null }])).toThrow('Unknown leaderboard send grade');
  });

  it('combines categories by gender and re-ranks ties without changing the category rankings', () => {
    const rankings: RallyRankings = {
      beginner: {
        female: [
          { rank: 1, nickname: 'Zoe', total: 40, sends: 2, signed: 1 },
          { rank: 2, nickname: 'Cara', total: 0, sends: 0, signed: 0 },
        ],
        male: [{ rank: 1, nickname: 'Dan', total: 20, sends: 1, signed: 1 }],
      },
      open: {
        female: [
          { rank: 1, nickname: 'Amy', total: 40, sends: 1, signed: 1 },
          { rank: 2, nickname: 'Beth', total: 20, sends: 1, signed: 0 },
        ],
        male: [{ rank: 1, nickname: 'Eli', total: 30, sends: 1, signed: 1 }],
      },
    };
    const result = combineRallyDivisions(rankings);
    expect(result.female.map(e => [e.nickname, e.rank])).toEqual([
      ['Amy', 1], ['Zoe', 1], ['Beth', 3], ['Cara', 4],
    ]);
    expect(result.male.map(e => [e.nickname, e.rank])).toEqual([['Eli', 1], ['Dan', 2]]);
    expect(result.female[1]).toMatchObject({ sends: 2, signed: 1 });
    expect(rankings.beginner.female.map(e => e.rank)).toEqual([1, 2]);
    expect(rankings.open.male[0].rank).toBe(1);
  });

  it('redirects the old leaderboard URL and preserves TV mode', async () => {
    const response = await oldRallyUrl({ url: new URL('http://localhost/xmas-rally-2026?board') } as any);
    expect(response.status).toBe(308);
    expect(response.headers.get('Location')).toBe('/xmas26?board');
  });

  it('counts registered climbers from the rally start without an end cutoff, in separate divisions', async () => {
    const registrations = [
      { customer_id: A, category: 'beginner', division: 'female' },
      { customer_id: B, category: 'beginner', division: 'female' },
      { customer_id: C, category: 'open', division: 'male' },
    ];
    const names = [A, B, C, D].map((id, i) => ({ customer_id: id, nickname: `Climber${i}` }));
    const rows = [
      { customer_id: A, grade: 'V7', logged_at: '2026-12-15T03:59:59.999Z', submission_id: 's' },
      { customer_id: A, grade: 'V0', logged_at: '2026-12-15T04:00:00.000Z', submission_id: 's' },
      { customer_id: A, grade: 'V1', logged_at: '2026-12-22T11:29:59.999Z', submission_id: null },
      { customer_id: A, grade: 'V7', logged_at: '2026-12-22T11:30:00.000Z', submission_id: 's' },
      { customer_id: A, grade: 'V2', logged_at: '2026-12-22T16:59:59.999Z', submission_id: 's' },
      { customer_id: A, grade: 'V3', logged_at: '2026-12-22T17:00:00.000Z', submission_id: 's' },
      { customer_id: B, grade: 'V1', logged_at: '2026-12-20T00:00:00.000Z', submission_id: 's' },
      { customer_id: C, grade: 'V3', logged_at: '2026-12-20T00:00:00.000Z', submission_id: 's' },
      { customer_id: D, grade: 'V7', logged_at: '2026-12-20T00:00:00.000Z', submission_id: 's' },
    ];
    const bounds: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'xmas_rally_2026_participants') return makeBuilder({ data: registrations, error: null });
      if (table === 'leaderboard_nicknames') return makeBuilder({ data: names, error: null });
      const b = makeBuilder();
      let start = '';
      b.gte = vi.fn((_column: string, value: string) => { start = value; bounds.push(value); return b; });
      b.lt = vi.fn((_column: string, value: string) => { bounds.push(value); return b; });
      b.range = vi.fn(() => makeBuilder({ data: rows.filter(row => row.logged_at >= start), error: null }));
      return b;
    });

    const response = await publicBoard({} as any);
    const { rankings } = await response.json();
    expect(bounds).toEqual(['2026-12-15T04:00:00.000Z']);
    expect(rankings.beginner.female).toEqual([
      { rank: 1, nickname: 'Climber0', total: 330, sends: 5, signed: 4 },
      { rank: 2, nickname: 'Climber1', total: 20, sends: 1, signed: 1 },
    ]);
    expect(rankings.open.male).toEqual([{ rank: 1, nickname: 'Climber2', total: 60, sends: 1, signed: 1 }]);
    expect(rankings.open.female).toEqual([]);
    expect(JSON.stringify(rankings)).not.toContain(D);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('recalculates existing sends by grade, including participants without sends', async () => {
    mockFrom.mockImplementation((table: string) => {
      const data = table === 'xmas_rally_2026_participants'
        ? [{ customer_id: A, category: 'open', division: 'male' }, { customer_id: B, category: 'open', division: 'male' }]
        : table === 'leaderboard_effective_sends'
          ? [{ customer_id: A, grade: 'V1', points: 15, submission_id: 's' }, { customer_id: A, grade: 'V0', points: 10, submission_id: null }]
          : [{ customer_id: A, nickname: 'Alice' }, { customer_id: B, nickname: 'Bob' }];
      const builder = makeBuilder({ data, error: null });
      builder.lt = vi.fn().mockReturnValue(builder);
      return builder;
    });
    const response = await publicBoard({} as any);
    const { rankings } = await response.json();
    expect(rankings.open.male).toEqual([
      { rank: 1, nickname: 'Alice', total: 30, sends: 2, signed: 1 },
      { rank: 2, nickname: 'Bob', total: 0, sends: 0, signed: 0 },
    ]);
  });

  it('reports database errors instead of showing an empty ranking', async () => {
    mockFrom.mockImplementation(() => {
      const b = makeBuilder({ data: null, error: { message: 'database unavailable' } });
      b.lt = vi.fn().mockReturnValue(b);
      return b;
    });
    const response = await publicBoard({} as any);
    expect(response.status).toBe(500);
  });

  it('includes registrations without nicknames, exposes only first names, and prefers nicknames', async () => {
    const registrations = [
      { customer_id: A, category: 'open', division: 'female', customers: { full_name: '  Alice   Smith  ' } },
      { customer_id: B, category: 'open', division: 'female', customers: { full_name: 'Bob Jones' } },
      { customer_id: C, category: 'open', division: 'female', customers: { full_name: 'Carol Taylor' } },
      { customer_id: D, category: 'beginner', division: 'male', customers: null },
    ];
    const registrationQuery = makeBuilder({ data: registrations, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'xmas_rally_2026_participants') return registrationQuery;
      const data = table === 'leaderboard_effective_sends'
        ? [{ customer_id: A, grade: 'V2', submission_id: 's' }, { customer_id: C, grade: 'V1', submission_id: null }]
        : [{ customer_id: C, nickname: 'Rockstar' }];
      const builder = makeBuilder({ data, error: null });
      builder.lt = vi.fn().mockReturnValue(builder);
      return builder;
    });

    const response = await publicBoard({} as any);
    const { rankings } = await response.json();
    expect(registrationQuery.select).toHaveBeenCalledWith('customer_id, category, division, customers(full_name)');
    expect(rankings.open.female).toEqual([
      { rank: 1, nickname: 'Alice', total: 40, sends: 1, signed: 1 },
      { rank: 2, nickname: 'Rockstar', total: 20, sends: 1, signed: 0 },
      { rank: 3, nickname: 'Bob', total: 0, sends: 0, signed: 0 },
    ]);
    expect(rankings.beginner.male).toEqual([
      { rank: 1, nickname: 'Registered climber', total: 0, sends: 0, signed: 0 },
    ]);
    expect(JSON.stringify(rankings)).not.toMatch(/Smith|Jones|Carol|Taylor|customer_id/);
  });

  it('returns updated scores and newly registered customers on the next request', async () => {
    const registrations = [
      { customer_id: A, category: 'beginner', division: 'male', customers: { full_name: 'Alice Smith' } },
    ];
    let sends = [{ customer_id: A, grade: 'V0', submission_id: 's' }];
    mockFrom.mockImplementation((table: string) => {
      const builder = makeBuilder({
        data: table === 'xmas_rally_2026_participants' ? registrations : table === 'leaderboard_effective_sends' ? sends : [], error: null,
      });
      builder.lt = vi.fn().mockReturnValue(builder);
      return builder;
    });
    const initial = await publicBoard({} as any);
    expect((await initial.json()).rankings.beginner.male).toEqual([
      { rank: 1, nickname: 'Alice', total: 10, sends: 1, signed: 1 },
    ]);

    registrations.push({
      customer_id: B, category: 'beginner', division: 'male', customers: { full_name: 'Bob Jones' },
    });
    sends = [{ customer_id: A, grade: 'V0', submission_id: 's' }, { customer_id: A, grade: 'V2', submission_id: 's' }];
    const refreshed = await publicBoard({} as any);
    expect((await refreshed.json()).rankings.beginner.male).toEqual([
      { rank: 1, nickname: 'Alice', total: 50, sends: 2, signed: 2 },
      { rank: 2, nickname: 'Bob', total: 0, sends: 0, signed: 0 },
    ]);
    expect(initial.headers.get('Cache-Control')).toBe('no-store');
    expect(refreshed.headers.get('Cache-Control')).toBe('no-store');
  });

  it('counts event sends beyond the first database page', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'xmas_rally_2026_participants')
        return makeBuilder({ data: [{ customer_id: A, category: 'open', division: 'male' }], error: null });
      if (table === 'leaderboard_nicknames')
        return makeBuilder({ data: [{ customer_id: A, nickname: 'Climber' }], error: null });
      const b = makeBuilder();
      b.lt = vi.fn().mockReturnValue(b);
      b.range = vi.fn((from: number) => makeBuilder({
        data: Array.from({ length: from === 0 ? 1000 : 1 }, () => ({
          customer_id: A, grade: 'V0', submission_id: 'signed',
        })),
        error: null,
      }));
      return b;
    });
    const { rankings } = await (await publicBoard({} as any)).json();
    expect(rankings.open.male[0]).toMatchObject({ total: 10010, sends: 1001, signed: 1001 });
  });
});

describe('Xmas Rally registration', () => {
  it('requires staff authentication for reads, updates and removal', async () => {
    mockAuth.mockResolvedValue(null);
    expect((await participants(request('GET'))).status).toBe(401);
    expect((await POST(request('POST', { customer_id: A, category: 'beginner', division: 'female' }))).status).toBe(401);
    expect((await DELETE(request('DELETE', { customer_id: A }))).status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('validates the participant category and division before saving', async () => {
    expect((await POST(request('POST', { customer_id: A, category: 'other', division: 'female' }))).status).toBe(400);
    expect((await POST(request('POST', { customer_id: A, category: 'beginner', division: 'other' }))).status).toBe(400);
    expect((await POST(request('POST', { customer_id: 'bad', category: 'beginner', division: 'female' }))).status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('lets staff save and remove a participant without deleting their sends', async () => {
    const b = makeBuilder();
    mockFrom.mockReturnValue(b);
    const input = { customer_id: A, category: 'open', division: 'male' };
    expect((await POST(request('POST', input))).status).toBe(200);
    expect(b.upsert).toHaveBeenCalledWith(input, { onConflict: 'customer_id' });
    expect((await DELETE(request('DELETE', { customer_id: A }))).status).toBe(200);
    expect(b.delete).toHaveBeenCalled();
    expect(b.eq).toHaveBeenCalledWith('customer_id', A);
    expect(mockFrom.mock.calls.every(([table]) => table === 'xmas_rally_2026_participants')).toBe(true);
  });
});
