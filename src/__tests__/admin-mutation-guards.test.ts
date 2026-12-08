import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAdminOnly = vi.hoisted(() => vi.fn());
const mockFrom = vi.hoisted(() => vi.fn());

vi.mock('../lib/auth', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/auth')>(),
  adminOnly: mockAdminOnly,
}));
vi.mock('../lib/db', () => ({ db: { from: mockFrom } }));

import { POST as postEvent } from '../pages/api/events/index';
import { DELETE as deleteEvent, PATCH as patchEvent } from '../pages/api/events/[id]';
import { POST as postRouteSetting } from '../pages/api/routesetting/index';
import { DELETE as deleteRouteSetting, PATCH as patchRouteSetting } from '../pages/api/routesetting/[id]';

const blocked = () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
const eventId = 'aaaa0000-0000-0000-0000-000000000001';

beforeEach(() => {
  mockAdminOnly.mockReset();
  mockAdminOnly.mockImplementation(async () => blocked());
  mockFrom.mockReset();
});

describe('admin-only event and route-setting mutations', () => {
  it.each([
    ['create event', () => postEvent({
      request: new Request('http://localhost/api/events', { method: 'POST' }),
    } as any)],
    ['update event', () => patchEvent({
      params: { id: eventId },
      request: new Request(`http://localhost/api/events/${eventId}`, { method: 'PATCH' }),
    } as any)],
    ['delete event', () => deleteEvent({
      params: { id: eventId },
      request: new Request(`http://localhost/api/events/${eventId}`, { method: 'DELETE' }),
    } as any)],
    ['create route setting', () => postRouteSetting({
      request: new Request('http://localhost/api/routesetting', { method: 'POST' }),
    } as any)],
    ['update route setting', () => patchRouteSetting({
      params: { id: eventId },
      request: new Request(`http://localhost/api/routesetting/${eventId}`, { method: 'PATCH' }),
    } as any)],
    ['delete route setting', () => deleteRouteSetting({
      params: { id: eventId },
      request: new Request(`http://localhost/api/routesetting/${eventId}`, { method: 'DELETE' }),
    } as any)],
  ])('rejects non-admin callers attempting to %s', async (_operation, invoke) => {
    const response = await invoke();
    expect(response.status).toBe(403);
    expect(mockAdminOnly).toHaveBeenCalledOnce();
    expect(mockFrom).not.toHaveBeenCalled();
  });
});
