import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeBuilder } from './_utils';

// ── Mock src/lib/db before importing the handlers ─────────────────────────────
const mockFromFn = vi.hoisted(() => vi.fn());
const mockRpcFn = vi.hoisted(() => vi.fn());

vi.mock('../lib/db', () => ({
  db: { from: mockFromFn, rpc: mockRpcFn },
}));

vi.mock('../lib/part-timers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/part-timers')>();
  return {
    ...actual,
    fetchPartTimers: vi.fn().mockResolvedValue([
      { id: '1', name: 'Xuan Tung', aliases: [], active: true },
      { id: '2', name: 'Hong Hanh', aliases: [], active: false },
      { id: '3', name: 'Minh Chau', aliases: [], active: true },
      { id: '4', name: 'Kim An', aliases: [], active: true },
    ]),
  };
});

import { signToken } from '../lib/auth';
import { gymToday } from '../lib/validate';
import { POST, DELETE } from '../pages/api/schedule/[id]/claim';
import { POST as schedulePost } from '../pages/api/schedule/index';
import { PATCH as schedulePatch, DELETE as scheduleDelete } from '../pages/api/schedule/[id]';

const SHIFT_ID = 'bbbb0000-0000-0000-0000-000000000001';

const partTimerToken = () => signToken('parttime', 'staff');
const adminToken     = () => signToken('boss',     'admin');

function makeReq(token: string | null, body?: unknown): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(`http://localhost/api/schedule/${SHIFT_ID}/claim`, {
    method: 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** An open part-time slot as the update would return it once claimed. */
const claimedRow = {
  id: SHIFT_ID,
  staff_name: 'Kim An',
  date: '2099-06-15',
  start_time: '09:00',
  end_time: '14:00',
  shift_type: 'part_time',
  claimed_by: 'Kim An',
  claimed_by_account: 'parttime',
};

/** Make `db.from('schedule_entries')` resolve to `result` for every chain. */
function stubDb(result: { data: any; error: any }) {
  mockFromFn.mockImplementation(() => makeBuilder(result));
}

beforeEach(() => {
  mockFromFn.mockReset();
  mockRpcFn.mockReset();
  stubDb({ data: [], error: null });
});

// ── Who may author a shift ────────────────────────────────────────────────────
// The admin owns the roster; a part-timer's only way onto it is claiming a slot
// the admin posted. Without this, a part-timer could invent their own work.
describe('schedule writes are admin-only', () => {
  const shift = {
    staff_name: 'Kim An', date: '2099-06-15', start_time: '09:00', end_time: '14:00',
  };

  function writeReq(token: string, body: unknown = shift): Request {
    return new Request(`http://localhost/api/schedule/${SHIFT_ID}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  }

  it('refuses a part-timer posting an assigned shift', async () => {
    const res = await schedulePost({ request: writeReq(partTimerToken()) } as any);
    expect(res.status).toBe(403);
    expect(mockFromFn).not.toHaveBeenCalledWith('schedule_entries');
  });

  it('refuses a part-timer posting an open part-time slot', async () => {
    const body = { ...shift, staff_name: '', shift_type: 'part_time' };
    const res = await schedulePost({ request: writeReq(partTimerToken(), body) } as any);
    expect(res.status).toBe(403);
  });

  it('accepts Xuan Tung and rejects Hong Hanh as pre-assigned part-timers', async () => {
    const body = { ...shift, staff_name: 'Xuan Tung', shift_type: 'part_time' };
    const accepted = await schedulePost({ request: writeReq(adminToken(), body) } as any);
    expect(accepted.status).toBe(200);

    const rejected = await schedulePost({
      request: writeReq(adminToken(), { ...body, staff_name: 'Hong Hanh' }),
    } as any);
    expect(rejected.status).toBe(400);
  });

  it('refuses a part-timer editing a shift', async () => {
    const res = await schedulePatch({ params: { id: SHIFT_ID }, request: writeReq(partTimerToken()) } as any);
    expect(res.status).toBe(403);
  });

  it('refuses a part-timer deleting a shift', async () => {
    const res = await scheduleDelete({ params: { id: SHIFT_ID }, request: writeReq(partTimerToken()) } as any);
    expect(res.status).toBe(403);
    expect(mockFromFn).not.toHaveBeenCalledWith('schedule_entries');
  });

  it('allows an admin to continue editing the full shift entry', async () => {
    const builder = makeBuilder({ data: { id: SHIFT_ID, ...shift }, error: null });
    mockFromFn.mockImplementation(() => builder);

    const res = await schedulePatch({ params: { id: SHIFT_ID }, request: writeReq(adminToken()) } as any);

    expect(res.status).toBe(200);
    expect(builder.update).toHaveBeenCalledWith(expect.objectContaining({
      staff_name: 'Kim An', date: '2099-06-15', start_time: '09:00', end_time: '14:00',
    }));
  });

  it('refuses without a session at all, and says so as 401 not 403', async () => {
    const req = new Request('http://localhost/api/schedule', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(shift),
    });
    const res = await schedulePost({ request: req } as any);
    expect(res.status).toBe(401);
  });

  it('lets an admin post an open part-time slot with no name on it', async () => {
    const builder = makeBuilder({ data: { id: SHIFT_ID, ...shift, staff_name: '' }, error: null });
    mockFromFn.mockImplementation(() => builder);

    const body = { ...shift, staff_name: '', shift_type: 'part_time' };
    const res = await schedulePost({ request: writeReq(adminToken(), body) } as any);

    expect(res.status).toBe(200);
    expect(builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({ staff_name: '', shift_type: 'part_time', claimed_by: '' }),
    );
  });
});

// ── Part-timer shift-hour edits ───────────────────────────────────────────────
describe('PATCH /api/schedule/:id for part-timer hours', () => {
  function editReq(token: string | null, body: unknown): Request {
    return new Request(`http://localhost/api/schedule/${SHIFT_ID}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  it('updates only start and end times on a shift claimed by the signed-in account', async () => {
    mockRpcFn.mockResolvedValue({
      data: { entry: { ...claimedRow, start_time: '10:00', end_time: '15:00' }, opening_entries: [] },
      error: null,
    });

    const res = await schedulePatch({
      params: { id: SHIFT_ID },
      request: editReq(partTimerToken(), { start_time: '10:00', end_time: '15:00' }),
    } as any);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      entry: { start_time: '10:00', end_time: '15:00' },
    });
    expect(mockRpcFn).toHaveBeenCalledWith('update_claimed_part_time_shift_hours', {
      p_shift_id: SHIFT_ID,
      p_claimed_by_account: 'parttime',
      p_start_time: '10:00',
      p_end_time: '15:00',
      p_today: gymToday(),
    });
  });

  it('returns a newly opened remainder when shortening a shift', async () => {
    const opening = {
      id: 'cccc0000-0000-0000-0000-000000000001',
      date: claimedRow.date,
      start_time: '19:00',
      end_time: '22:00',
      staff_name: '',
      shift_type: 'part_time',
    };
    mockRpcFn.mockResolvedValue({
      data: {
        entry: { ...claimedRow, start_time: '16:00', end_time: '19:00' },
        opening_entries: [opening],
      },
      error: null,
    });

    const res = await schedulePatch({
      params: { id: SHIFT_ID },
      request: editReq(partTimerToken(), { start_time: '16:00', end_time: '19:00' }),
    } as any);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ opening_entries: [opening] });
  });

  it('does not allow part-timers to change the staff name, date, or notes', async () => {
    const res = await schedulePatch({
      params: { id: SHIFT_ID },
      request: editReq(partTimerToken(), {
        start_time: '10:00', end_time: '15:00', staff_name: 'Someone else',
      }),
    } as any);

    expect(res.status).toBe(403);
    expect(mockFromFn).not.toHaveBeenCalledWith('schedule_entries');
  });

  it('refuses an unowned, non-part-time, or past shift when no row matches', async () => {
    mockRpcFn.mockResolvedValue({ data: null, error: null });
    const res = await schedulePatch({
      params: { id: SHIFT_ID },
      request: editReq(partTimerToken(), { start_time: '10:00', end_time: '15:00' }),
    } as any);

    expect(res.status).toBe(403);
  });

  it('validates both times before attempting the update', async () => {
    const res = await schedulePatch({
      params: { id: SHIFT_ID },
      request: editReq(partTimerToken(), { start_time: '25:00', end_time: '15:00' }),
    } as any);

    expect(res.status).toBe(400);
    expect(mockRpcFn).not.toHaveBeenCalled();
  });

  it('rejects an end time that is not after the start time', async () => {
    const res = await schedulePatch({
      params: { id: SHIFT_ID },
      request: editReq(partTimerToken(), { start_time: '15:00', end_time: '15:00' }),
    } as any);

    expect(res.status).toBe(400);
    expect(mockRpcFn).not.toHaveBeenCalled();
  });
});

// ── Claiming ──────────────────────────────────────────────────────────────────
describe('POST /api/schedule/:id/claim', () => {
  it('rejects an unauthenticated request', async () => {
    const res = await POST({ params: { id: SHIFT_ID }, request: makeReq(null, { part_timer_name: 'Kim An' }) } as any);
    expect(res.status).toBe(401);
  });

  it('rejects a malformed id before touching the DB', async () => {
    const res = await POST({ params: { id: 'not-a-uuid' }, request: makeReq(partTimerToken(), { part_timer_name: 'Kim An' }) } as any);
    expect(res.status).toBe(400);
    // The auth check itself reads `revoked_tokens`; what must not happen is a
    // schedule write on an id we already know is junk.
    expect(mockFromFn).not.toHaveBeenCalledWith('schedule_entries');
  });

  it('requires a name to be picked', async () => {
    const res = await POST({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken(), {}) } as any);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'Please select your name' });
  });

  it('lets full-time staff and a typed-in "Other" name claim a slot', async () => {
    for (const name of ['Huyen', 'Mallory']) {
      const builder = makeBuilder({ data: [{ ...claimedRow, staff_name: name }], error: null });
      mockFromFn.mockImplementation(() => builder);
      const res = await POST({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken(), { part_timer_name: name }) } as any);
      expect(res.status).toBe(200);
      expect(builder.update).toHaveBeenCalledWith(expect.objectContaining({ staff_name: name }));
    }
  });

  it('snaps a roster name typed in different case or spacing to the roster spelling', async () => {
    const builder = makeBuilder({ data: [claimedRow], error: null });
    mockFromFn.mockImplementation(() => builder);
    await POST({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken(), { part_timer_name: '  minh   CHAU ' }) } as any);
    expect(builder.update).toHaveBeenCalledWith(expect.objectContaining({ staff_name: 'Minh Chau', claimed_by: 'Minh Chau' }));
  });

  it('rejects a name longer than the limit', async () => {
    const res = await POST({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken(), { part_timer_name: 'x'.repeat(301) }) } as any);
    expect(res.status).toBe(400);
    expect(mockFromFn).not.toHaveBeenCalledWith('schedule_entries');
  });

  it('claims an open slot and stamps the name and account on it', async () => {
    const builder = makeBuilder({ data: [claimedRow], error: null });
    mockFromFn.mockImplementation(() => builder);

    const res = await POST({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken(), { part_timer_name: 'Kim An' }) } as any);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ entry: claimedRow });
    expect(builder.update).toHaveBeenCalledWith(
      expect.objectContaining({ staff_name: 'Kim An', claimed_by: 'Kim An', claimed_by_account: 'parttime' }),
    );
    // The update is conditional on the slot still being open — that is what makes
    // two simultaneous claims safe.
    expect(builder.eq).toHaveBeenCalledWith('staff_name', '');
    expect(builder.eq).toHaveBeenCalledWith('shift_type', 'part_time');
  });

  it('returns 409 when the slot was taken a moment earlier (0 rows updated)', async () => {
    stubDb({ data: [], error: null });
    const res = await POST({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken(), { part_timer_name: 'Kim An' }) } as any);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/no longer open/i) });
  });

  it('surfaces a DB failure as a 500', async () => {
    stubDb({ data: null, error: { message: 'connection timeout' } });
    const res = await POST({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken(), { part_timer_name: 'Kim An' }) } as any);
    expect(res.status).toBe(500);
  });
});

// ── Releasing ─────────────────────────────────────────────────────────────────
describe('DELETE /api/schedule/:id/claim', () => {
  /** Make the initial read return `row`, and the follow-up update succeed. */
  function stubRead(row: any) {
    mockFromFn.mockImplementation(() => {
      const b = makeBuilder({ data: row, error: null });
      b.maybeSingle = vi.fn().mockResolvedValue({ data: row, error: null });
      b.single      = vi.fn().mockResolvedValue({ data: { ...row, staff_name: '' }, error: null });
      return b;
    });
  }

  const futureClaim = {
    id: SHIFT_ID, date: '2099-06-15', shift_type: 'part_time',
    staff_name: 'Kim An', claimed_by_account: 'parttime',
  };

  it('rejects an unauthenticated request', async () => {
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(null) } as any);
    expect(res.status).toBe(401);
  });

  it('404s on a shift that does not exist', async () => {
    stubRead(null);
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken()) } as any);
    expect(res.status).toBe(404);
  });

  it('refuses to release a normal assigned shift', async () => {
    stubRead({ ...futureClaim, shift_type: 'assigned' });
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken()) } as any);
    expect(res.status).toBe(403);
  });

  it('409s on a slot that is already open', async () => {
    stubRead({ ...futureClaim, staff_name: '' });
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken()) } as any);
    expect(res.status).toBe(409);
  });

  it('refuses to release a claim made from a different account', async () => {
    stubRead({ ...futureClaim, claimed_by_account: 'someone-else' });
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken()) } as any);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/different account/i) });
  });

  it('refuses to release a shift whose date has passed', async () => {
    stubRead({ ...futureClaim, date: '2020-01-01' });
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken()) } as any);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/already passed/i) });
  });

  it('lets an admin release a past shift the shared account could not', async () => {
    stubRead({ ...futureClaim, date: '2020-01-01' });
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(adminToken()) } as any);
    expect(res.status).toBe(200);
  });

  it('releases an upcoming shift back to the open pool', async () => {
    stubRead(futureClaim);
    const res = await DELETE({ params: { id: SHIFT_ID }, request: makeReq(partTimerToken()) } as any);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ entry: { staff_name: '' } });
  });
});
