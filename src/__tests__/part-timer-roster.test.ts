import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const fetchRoster = vi.hoisted(() => vi.fn());
const fetchRates = vi.hoisted(() => vi.fn());

vi.mock('../lib/db', () => ({ db: { rpc } }));
vi.mock('../lib/part-timers', () => ({ fetchPartTimers: fetchRoster, fetchPartTimerRates: fetchRates }));

import { signToken } from '../lib/auth';
import { GET } from '../pages/api/part-timers/index';
import { POST } from '../pages/api/part-timers/save';
import { DELETE } from '../pages/api/part-timers/[id]';

const id = '00000000-0000-4000-8000-000000000009';
const roster = [{ id, name: 'Example Worker', aliases: [], active: true }];
const rates = [{ part_timer_id: id, effective_from: '2026-01-01', rate: 35000 }];
const admin = signToken('boss', 'admin');
const staff = signToken('parttime', 'staff');

function request(token: string | null, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request('http://localhost/api/part-timers', {
    method: body === undefined ? 'GET' : 'POST',
    headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: roster[0], error: null });
  fetchRoster.mockReset().mockResolvedValue(roster);
  fetchRates.mockReset().mockResolvedValue(rates);
});

describe('part-timer roster API', () => {
  it('only exposes rates to admins', async () => {
    expect(await (await GET({ request: request(admin) } as any)).json()).toEqual({ roster, rates });
    expect(await (await GET({ request: request(staff) } as any)).json()).toEqual({ roster });
    expect(fetchRates).toHaveBeenCalledTimes(1);
    expect((await GET({ request: request(null) } as any)).status).toBe(401);
  });

  it('rejects roster writes from staff', async () => {
    const res = await POST({ request: request(staff, { name: 'New', active: true }) } as any);
    expect(res.status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('saves edits and optional dated rates atomically', async () => {
    const res = await POST({ request: request(admin, {
      id, name: '  Example   Worker  ', active: false, rate: 40000, effective_from: '2026-12-01',
    }) } as any);
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('save_part_timer', {
      p_id: id, p_name: 'Example Worker', p_active: false, p_rate: 40000, p_effective_from: '2026-12-01',
    });
  });

  it('rejects invalid rate dates and new staff without a rate', async () => {
    for (const body of [
      { name: 'New', active: true },
      { id, name: 'New', active: true, rate: 35000, effective_from: '2026-02-30' },
      { id, name: 'New', active: true, rate: -1, effective_from: '2026-12-01' },
    ]) {
      expect((await POST({ request: request(admin, body) } as any)).status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reports database conflicts and failures', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '23505', message: 'duplicate' } });
    const body = { id, name: 'New', active: true };
    expect((await POST({ request: request(admin, body) } as any)).status).toBe(409);
    fetchRoster.mockRejectedValueOnce(new Error('database unavailable'));
    expect((await GET({ request: request(admin) } as any)).status).toBe(500);
  });

  it('only lets admins delete a valid roster entry', async () => {
    expect((await DELETE({ request: request(null), params: { id } } as any)).status).toBe(401);
    expect((await DELETE({ request: request(staff), params: { id } } as any)).status).toBe(403);
    expect((await DELETE({ request: request(admin), params: { id: 'invalid' } } as any)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    expect((await DELETE({ request: request(admin), params: { id } } as any)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('delete_part_timer', { p_id: id });
  });

  it('reports missing roster entries and database failures when deleting', async () => {
    rpc.mockResolvedValueOnce({ error: { code: 'P0002', message: 'not found' } })
      .mockResolvedValueOnce({ error: { code: 'other', message: 'database unavailable' } });
    expect((await DELETE({ request: request(admin), params: { id } } as any)).status).toBe(404);
    expect((await DELETE({ request: request(admin), params: { id } } as any)).status).toBe(500);
  });
});
