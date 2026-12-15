import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeBuilder } from './_utils';

const mockFromFn = vi.hoisted(() => vi.fn());
const mockRpcFn = vi.hoisted(() => vi.fn());
const mockAuthFromRequest = vi.hoisted(() => vi.fn());

vi.mock('../lib/db', () => ({
  db: { from: mockFromFn, rpc: mockRpcFn },
}));
vi.mock('../lib/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/auth')>(),
  authFromRequest: mockAuthFromRequest,
}));

import { GET, POST } from '../pages/api/public/leaderboard';
import { nicknameError } from '../lib/nickname';
import { STAFF_NAMES } from '../lib/staff';
import { verifySubmission } from '../lib/leaderboard-sig';

const ALICE = { id: 'aaaa0000-0000-0000-0000-000000000001', full_name: 'Alice Nguyen' };
const BOB   = 'bbbb0000-0000-0000-0000-000000000002';

function get(query = '') {
  return GET({ url: new URL(`http://localhost/api/public/leaderboard${query}`) } as any);
}

beforeEach(() => {
  mockFromFn.mockReset();
  mockRpcFn.mockReset();
  mockRpcFn.mockReturnValue(makeBuilder({ data: null, error: { code: 'PGRST202', message: 'function missing' } }));
  mockAuthFromRequest.mockResolvedValue({ username: 'parttimer', role: 'staff' });
  mockFromFn.mockImplementation(() => makeBuilder({ data: null, error: null }));
});

// ── Ranking ───────────────────────────────────────────────────────────────────
describe('GET /api/public/leaderboard — ranking', () => {
  it('uses database totals and caches only public ranking responses', async () => {
    mockRpcFn.mockReturnValue(makeBuilder({ data: [
      { customer_id: ALICE.id, total: 35, sends: 2, signed: 1 },
    ], error: null }));
    mockFromFn.mockReturnValue(makeBuilder({ data: [{ customer_id: ALICE.id, nickname: 'CrimpQueen' }], error: null }));
    const response = await get();
    expect(await response.json()).toEqual({ leaderboard: [
      { rank: 1, nickname: 'CrimpQueen', total: 35, sends: 2, signed: 1 },
    ] });
    expect(mockRpcFn).toHaveBeenCalledWith('leaderboard_send_totals', { p_start: null, p_end: null });
    expect(mockFromFn).not.toHaveBeenCalledWith('leaderboard_sends');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=120');
    expect((await get('?extra=1')).headers.get('Cache-Control')).toBe('no-store');
  });

  it('pages past the 1000-row cap so every send is counted', async () => {
    const page1 = Array.from({ length: 1000 }, () => ({ customer_id: ALICE.id, points: 10, submission_id: 's' }));
    const page2 = Array.from({ length: 5 },    () => ({ customer_id: ALICE.id, points: 10, submission_id: null }));

    mockFromFn.mockImplementation((table: string) => {
      if (table === 'leaderboard_sends') {
        const b = makeBuilder();
        b.range = vi.fn((from: number) => makeBuilder({ data: from === 0 ? page1 : page2, error: null }));
        return b;
      }
      if (table === 'leaderboard_nicknames') {
        return makeBuilder({ data: [{ customer_id: ALICE.id, nickname: 'CrimpQueen' }], error: null });
      }
      return makeBuilder();
    });

    const body = await (await get()).json();

    expect(body.leaderboard).toEqual([
      { rank: 1, nickname: 'CrimpQueen', total: 10050, sends: 1005, signed: 1000 },
    ]);
  });

  it('gives equal points the same rank', async () => {
    const ids = ['c1', 'c2', 'c3', 'c4'];
    const points = [50, 40, 40, 10];
    mockFromFn.mockImplementation((table: string) => {
      if (table === 'leaderboard_sends') {
        return makeBuilder({ data: ids.map((id, i) => ({ customer_id: id, points: points[i], submission_id: 's' })), error: null });
      }
      return makeBuilder({ data: ids.map((id, i) => ({ customer_id: id, nickname: `N${i}` })), error: null });
    });

    const body = await (await get()).json();

    expect(body.leaderboard.map((e: any) => e.rank)).toEqual([1, 2, 2, 4]);
  });

  it('reports a database failure', async () => {
    mockFromFn.mockImplementation(() => makeBuilder({ data: null, error: { message: 'boom' } }));
    const res = await get();
    expect(res.status).toBe(500);
  });

  it('does not mask aggregation errors with a fallback', async () => {
    mockRpcFn.mockReturnValue(makeBuilder({ data: null, error: { code: '42501', message: 'permission denied' } }));
    const response = await get();
    expect(response.status).toBe(500);
    expect(response.headers.get('Cache-Control')).toBeNull();
    expect(mockFromFn).not.toHaveBeenCalledWith('leaderboard_sends');
  });
});

// ── Step-1 lookup ─────────────────────────────────────────────────────────────
describe('GET /api/public/leaderboard?lookup=…', () => {
  /** customers → `customer`; nicknames: by customer_id → `own`, by ilike → `holder`. */
  function mockLookup(opts: { customer?: any; own?: string | null; holder?: string | null }) {
    mockFromFn.mockImplementation((table: string) => {
      if (table === 'customers') return makeBuilder({ data: opts.customer ?? null, error: null });
      if (table === 'leaderboard_nicknames') {
        const b = makeBuilder();
        b.maybeSingle = vi.fn().mockResolvedValue({
          data: opts.own ? { nickname: opts.own } : null, error: null,
        });
        b.single = vi.fn().mockResolvedValue({
          data: opts.holder ? { customer_id: opts.holder } : null, error: null,
        });
        return b;
      }
      return makeBuilder();
    });
  }

  it('finds the customer and their current nickname', async () => {
    mockLookup({ customer: ALICE, own: 'CrimpQueen' });
    const response = await get('?lookup=alice%20nguyen');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toEqual({ customerFound: true, existingNickname: 'CrimpQueen', nicknameError: null });
    expect(body.leaderboard).toBeUndefined();
  });

  it('does not accept a partial name match', async () => {
    mockLookup({ customer: ALICE });
    const body = await (await get('?lookup=Alice&nickname=Rocky')).json();
    expect(body.customerFound).toBe(false);
  });

  it('flags a nickname held by another climber', async () => {
    mockLookup({ customer: ALICE, holder: BOB });
    const body = await (await get('?lookup=Alice%20Nguyen&nickname=rockslayer')).json();
    expect(body.nicknameError).toMatch(/already taken/);
  });

  it('lets a climber keep their own nickname', async () => {
    mockLookup({ customer: ALICE, holder: ALICE.id });
    const body = await (await get('?lookup=Alice%20Nguyen&nickname=CrimpQueen')).json();
    expect(body.nicknameError).toBeNull();
  });

  it('applies the same nickname rules as submitting', async () => {
    mockLookup({ customer: ALICE });
    const body = await (await get('?lookup=Alice%20Nguyen&nickname=' + encodeURIComponent('_ok') )).json();
    expect(body.nicknameError).toBeNull();
    const bad = await (await get('?lookup=Alice%20Nguyen&nickname=' + encodeURIComponent('!nope'))).json();
    expect(bad.nicknameError).toMatch(/start with a letter or number/);
  });
});

// ── POST ordering ─────────────────────────────────────────────────────────────
describe('POST /api/public/leaderboard — nickname is saved last', () => {
  const PNG_1PX =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  function submit(staffName: string = STAFF_NAMES[0], overrides: Record<string, unknown> = {}) {
    return POST({
      request: new Request('http://localhost/api/public/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: ALICE.full_name, nickname: 'CrimpQueen', wall: 'W3',
          grades: { V3: 1 }, staff_name: staffName, signature_image: PNG_1PX,
          ...overrides,
        }),
      }),
    } as any);
  }

  it('rejects submissions without an authenticated staff session', async () => {
    mockAuthFromRequest.mockResolvedValueOnce(null);
    const res = await submit();
    expect(res.status).toBe(401);
    expect(mockFromFn).not.toHaveBeenCalled();
  });

  /** Every step succeeds except the ones named in `fail`; records the call order. */
  function mockSubmit(fail: { sends?: boolean; nickname?: any }) {
    const calls: string[] = [];
    const inserted: Record<string, any[]> = {};
    const deletedIds: string[][] = [];
    const reset = {
      id: 'r1', wall: 'W3', closes_at: '2020-01-01T00:00:00.000Z', opens_at: '2020-01-01T00:00:00.000Z',
      v0: 0, v1: 0, v2: 0, v3: 2, v4: 0, v5: 0, v6: 0, v7: 0, v8: 0,
    };
    mockFromFn.mockImplementation((table: string) => {
      if (table === 'part_timer_roster') {
        return makeBuilder({ data: [
          { id: '1', name: 'Xuan Tung', aliases: [], active: true },
          { id: '2', name: 'Former Staff', aliases: [], active: false },
        ], error: null });
      }
      const b = makeBuilder({
        data: table === 'customers' ? ALICE : table === 'wall_resets' ? reset : table === 'leaderboard_sends' ? [] : null,
        error: null,
      });
      b.insert = vi.fn((rows: any[]) => {
        calls.push(`insert:${table}`);
        inserted[table] = rows;
        const err = table === 'leaderboard_sends' && fail.sends ? { message: 'sends failed' } : null;
        return makeBuilder({ data: null, error: err });
      });
      b.upsert = vi.fn(() => {
        calls.push(`upsert:${table}`);
        return makeBuilder({ data: null, error: fail.nickname ?? null });
      });
      b.delete = vi.fn(() => {
        calls.push(`delete:${table}`);
        const deletion = makeBuilder();
        deletion.in = vi.fn((_column: string, ids: string[]) => { deletedIds.push(ids); return deletion; });
        return deletion;
      });
      return b;
    });
    return { calls, inserted, deletedIds };
  }

  it('saves the nickname only after the sends are in', async () => {
    const { calls } = mockSubmit({});
    const res = await submit();
    expect(res.status).toBe(200);
    expect(calls.indexOf('upsert:leaderboard_nicknames'))
      .toBeGreaterThan(calls.indexOf('insert:leaderboard_sends'));
  });

  it('accepts active roster sign-offs and rejects inactive ones', async () => {
    mockSubmit({});
    expect((await submit('Xuan Tung')).status).toBe(200);
    expect((await submit('Former Staff')).status).toBe(400);
  });

  it('leaves the nickname alone when the sends fail', async () => {
    const { calls } = mockSubmit({ sends: true });
    const res = await submit();
    expect(res.status).toBe(500);
    expect(calls).not.toContain('upsert:leaderboard_nicknames');
  });

  it('undoes the submission when the nickname was claimed in between', async () => {
    const { calls } = mockSubmit({ nickname: { code: '23505', message: 'duplicate key' } });
    const res = await submit();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/already taken/);
    expect(calls).toContain('delete:leaderboard_submissions');
  });

  it('saves and signs all walls with the correct counts, points, and signature images', async () => {
    const { inserted } = mockSubmit({});
    const response = await submit(STAFF_NAMES[0], { walls: [
      { wall: 'W1', grades: { V3: 2 } },
      { wall: 'W2', grades: { V3: 1 } },
    ] });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sends_count: 3, points_earned: 75 });
    const submissions = inserted.leaderboard_submissions;
    expect(submissions.map(s => [s.wall, s.grades, s.points])).toEqual([
      ['W1', { V3: 2 }, 50], ['W2', { V3: 1 }, 25],
    ]);
    expect(inserted.leaderboard_signature_images.map(i => i.submission_id)).toEqual(submissions.map(s => s.id));
    expect(inserted.leaderboard_sends.map(s => [s.wall, s.submission_id])).toEqual([
      ['W1', submissions[0].id], ['W1', submissions[0].id], ['W2', submissions[1].id],
    ]);
    for (const s of submissions) {
      expect(verifySubmission({
        submissionId: s.id, customerId: s.customer_id, wall: s.wall, grades: s.grades,
        sendsCount: s.sends_count, points: s.points, staffName: s.staff_name,
        signedAt: s.signed_at, imageSha256: s.image_sha256,
      }, s.signature)).toBe(true);
    }
  });

  it('validates every wall before saving anything', async () => {
    const { calls } = mockSubmit({});
    const response = await submit(STAFF_NAMES[0], { walls: [
      { wall: 'W1', grades: { V3: 1 } },
      { wall: 'W2', grades: { V3: 3 } },
    ] });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('V3 on W2');
    expect(calls).not.toContain('insert:leaderboard_submissions');
  });

  it('rolls back every wall if saving the sends fails', async () => {
    const { inserted, deletedIds } = mockSubmit({ sends: true });
    const response = await submit(STAFF_NAMES[0], { walls: [
      { wall: 'W1', grades: { V3: 1 } }, { wall: 'W2', grades: { V3: 1 } },
    ] });
    expect(response.status).toBe(500);
    expect(deletedIds).toEqual([inserted.leaderboard_submissions.map(s => s.id)]);
  });

  it('rejects duplicate walls and enforces the total send limit across walls', async () => {
    mockSubmit({});
    const duplicate = await submit(STAFF_NAMES[0], { walls: [
      { wall: 'W1', grades: { V3: 1 } }, { wall: 'w1', grades: { V3: 1 } },
    ] });
    expect(duplicate.status).toBe(400);
    expect((await duplicate.json()).error).toMatch(/more than once/);
    const tooMany = await submit(STAFF_NAMES[0], { walls: [
      { wall: 'W1', grades: { V3: 30 } }, { wall: 'W2', grades: { V3: 21 } },
    ] });
    expect(tooMany.status).toBe(400);
    expect((await tooMany.json()).error).toMatch(/Max 50/);
  });
});

describe('nicknameError', () => {
  it.each([
    ['RockSlayer', null],
    ['  padded  ', null],
    ['', /required/],
    ['x'.repeat(31), /30 characters/],
    ['Đức', /printable/],
    ['-dash', /start with a letter or number/],
  ])('%p', (nick, expected) => {
    const err = nicknameError(nick);
    if (expected === null) expect(err).toBeNull();
    else expect(err).toMatch(expected);
  });
});
