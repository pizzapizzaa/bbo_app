import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeBuilder } from './_utils';

const mockFrom = vi.hoisted(() => vi.fn());
const mockRpc = vi.hoisted(() => vi.fn());
const mockAuth = vi.hoisted(() => vi.fn());
vi.mock('../lib/db', () => ({ db: { from: mockFrom, rpc: mockRpc } }));
vi.mock('../lib/auth', async original => ({
  ...await original<typeof import('../lib/auth')>(),
  authFromRequest: mockAuth,
}));

import { GET, POST } from '../pages/api/leaderboard/sends';
import { fetchLeaderboardTotals } from '../lib/leaderboard-totals';
import { getWallAvailability } from '../lib/wall-config';

const customer = 'aaaa0000-0000-0000-0000-000000000001';
const send = 'bbbb0000-0000-0000-0000-000000000002';
const valid = {
  send_id: send, customer_id: customer, wall: 'W2', grade: 'V3',
  logged_at: '2026-12-20T15:30', removed: false, reason: 'Correct grade',
};
const context = (method: string, body?: unknown) => ({
  request: new Request('http://localhost/api/leaderboard/sends', {
    method, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }),
}) as any;

beforeEach(() => {
  mockAuth.mockResolvedValue({ username: 'admin', role: 'admin' });
  mockFrom.mockReset();
  mockFrom.mockImplementation(() => makeBuilder({ data: [], error: null }));
  mockRpc.mockReset();
  mockRpc.mockResolvedValue({ data: send, error: null });
});

describe('admin leaderboard send management', () => {
  it('rejects unauthenticated and non-admin reads and writes', async () => {
    mockAuth.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: 'staff' })
      .mockResolvedValueOnce(null).mockResolvedValueOnce({ role: 'staff' });
    expect((await GET(context('GET'))).status).toBe(401);
    expect((await GET(context('GET'))).status).toBe(403);
    expect((await POST(context('POST', valid))).status).toBe(401);
    expect((await POST(context('POST', valid))).status).toBe(403);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('returns all customers and effective sends with private caching', async () => {
    mockFrom.mockImplementation((table: string) => makeBuilder({
      data: table === 'customers' ? [{ id: customer, full_name: 'Alice' }] : [{ id: send, removed: true }],
      error: null,
    }));
    const response = await GET(context('GET'));
    expect(await response.json()).toEqual({
      customers: [{ id: customer, full_name: 'Alice' }], sends: [{ id: send, removed: true }],
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('records an atomic correction with the admin identity and Vietnam time', async () => {
    const response = await POST(context('POST', valid));
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('admin_correct_leaderboard_send', {
      p_send_id: send, p_customer_id: customer, p_wall: 'W2', p_grade: 'V3',
      p_logged_at: '2026-12-20T08:30:00.000Z', p_removed: false,
      p_reason: 'Correct grade', p_actor: 'admin',
    });
  });

  it('supports adding and restoring sends, preserving an unchanged exact timestamp', async () => {
    expect((await POST(context('POST', { ...valid, send_id: null }))).status).toBe(200);
    expect((await POST(context('POST', { ...valid, removed: false, logged_at: '2026-12-20T08:30:12.123456+00:00' }))).status).toBe(200);
    expect(mockRpc.mock.calls[1][1].p_logged_at).toBe('2026-12-20T08:30:12.123456+00:00');
  });

  it('submits sends across several walls and grades as one atomic batch', async () => {
    const sends = [{ wall: 'W1', grade: 'V0', count: 2 }, { wall: 'W6', grade: 'V8', count: 3 }];
    mockRpc.mockResolvedValue({ data: 5, error: null });
    const response = await POST(context('POST', { customer_id: customer, sends, logged_at: valid.logged_at, reason: 'Missed sends' }));
    expect(await response.json()).toEqual({ count: 5 });
    expect(mockRpc).toHaveBeenCalledOnce();
    expect(mockRpc).toHaveBeenCalledWith('admin_add_leaderboard_sends', {
      p_customer_id: customer, p_sends: sends, p_logged_at: '2026-12-20T08:30:00.000Z',
      p_reason: 'Missed sends', p_actor: 'admin',
    });
  });

  it('saves increases and selected removals in a single grid transaction', async () => {
    const grid = [
      { wall: 'W1', grade: 'V0', previous: 1, count: 0, remove_ids: [send] },
      { wall: 'W6', grade: 'V8', previous: 2, count: 4, remove_ids: [] },
    ];
    mockRpc.mockResolvedValue({ data: 3, error: null });
    const response = await POST(context('POST', { customer_id: customer, grid, logged_at: valid.logged_at, reason: 'Correct sends' }));
    expect(await response.json()).toEqual({ count: 3 });
    expect(mockRpc).toHaveBeenCalledWith('admin_set_leaderboard_grid', {
      p_customer_id: customer, p_grid: grid, p_logged_at: '2026-12-20T08:30:00.000Z',
      p_reason: 'Correct sends', p_actor: 'admin',
    });
  });

  it('rejects invalid grid removals and reports stale counts', async () => {
    const entry = { wall: 'W1', grade: 'V0', previous: 2, count: 1, remove_ids: [] };
    const payload = { customer_id: customer, grid: [entry], logged_at: valid.logged_at, reason: 'Correction' };
    expect((await POST(context('POST', payload))).status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Leaderboard sends changed. Refresh and try again.' } });
    expect((await POST(context('POST', { ...payload, grid: [{ ...entry, remove_ids: [send] }] }))).status).toBe(409);
  });

  it.each([
    [], [{ wall: 'W1', grade: 'V0', count: 0 }], [{ wall: 'W1', grade: 'V0', count: 51 }],
    [{ wall: 'W1', grade: 'V0', count: 1.5 }], [{ wall: 'W7', grade: 'V0', count: 1 }],
    [{ wall: 'W1', grade: 'V9', count: 1 }],
    [{ wall: 'W1', grade: 'V0', count: 1 }, { wall: 'W1', grade: 'V0', count: 2 }],
  ])('rejects invalid batches without writing: %o', async (...entries) => {
    expect((await POST(context('POST', {
      customer_id: customer, sends: entries, logged_at: valid.logged_at, reason: 'Correction',
    }))).status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it.each([
    { send_id: 'bad' }, { customer_id: 'bad' }, { wall: 'W7' }, { grade: 'V9' },
    { logged_at: '2026-02-30T12:00' }, { logged_at: '2026-02-30T12:00:00Z' },
    { reason: '   ' }, { removed: 'false' },
    { send_id: null, removed: true },
  ])('rejects invalid input %o', async patch => {
    expect((await POST(context('POST', { ...valid, ...patch }))).status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('surfaces database errors', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'database unavailable' } });
    expect((await POST(context('POST', valid))).status).toBe(500);
    mockFrom.mockImplementation(() => makeBuilder({ data: null, error: { message: 'database unavailable' } }));
    expect((await GET(context('GET'))).status).toBe(500);
  });
});

describe('effective sends', () => {
  it('uses active corrected grades for leaderboard scores', async () => {
    const builder = makeBuilder({ data: [{ customer_id: customer, grade: 'V3', submission_id: null }], error: null });
    mockFrom.mockReturnValue(builder);
    expect((await fetchLeaderboardTotals()).data).toEqual([{ customer_id: customer, total: 60, sends: 1, signed: 0 }]);
    expect(mockFrom).toHaveBeenCalledWith('leaderboard_effective_sends');
    expect(builder.eq).toHaveBeenCalledWith('removed', false);
  });

  it('uses active corrected sends for wall availability and surfaces read failures', async () => {
    const sends = makeBuilder({ data: [{ grade: 'V3' }], error: null });
    mockFrom.mockImplementation((table: string) => table === 'wall_resets'
      ? makeBuilder({ data: { closes_at: '2026-01-01T00:00:00Z', opens_at: '2026-01-01T01:00:00Z', v3: 2 }, error: null })
      : sends);
    expect((await getWallAvailability(customer, 'W2'))?.grades.V3.sent).toBe(1);
    expect(sends.eq).toHaveBeenCalledWith('removed', false);
    mockFrom.mockImplementation((table: string) => table === 'wall_resets'
      ? makeBuilder({ data: { closes_at: '2026-01-01T00:00:00Z' }, error: null })
      : makeBuilder({ data: null, error: { message: 'unavailable' } }));
    await expect(getWallAvailability(customer, 'W2')).rejects.toThrow('unavailable');
  });
});
