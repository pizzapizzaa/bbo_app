export const prerender = false;

import type { APIRoute } from 'astro';
import { authFromRequest, forbidden, ok, requireAdmin, serverError, unauthorized } from '../../../lib/auth';
import { db } from '../../../lib/db';
import { isValidDate, isValidUUID } from '../../../lib/validate';

export const POST: APIRoute = async ({ request }) => {
  if (!await requireAdmin(request)) {
    return await authFromRequest(request) ? forbidden('Only admins can edit the roster.') : unauthorized();
  }
  let body: { id?: unknown; name?: unknown; active?: unknown; rate?: unknown; effective_from?: unknown };
  try {
    body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid body');
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400 });
  }
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  const id = body.id === undefined || body.id === null ? null : body.id;
  const hasRate = body.rate !== undefined && body.rate !== null;
  if (!name || name.length > 100 || ['temp', '__other__', 'huyen', 'duyen ha'].includes(name.toLowerCase()) ||
      typeof body.active !== 'boolean' ||
      (id !== null && (typeof id !== 'string' || !isValidUUID(id))) ||
      (hasRate && (typeof body.rate !== 'number' || !Number.isSafeInteger(body.rate) || body.rate <= 0 ||
        Number(body.rate) > 2_147_483_647 || typeof body.effective_from !== 'string' ||
        !isValidDate(body.effective_from))) ||
      (!hasRate && body.effective_from != null) || (id === null && !hasRate)) {
    return new Response(JSON.stringify({ error: 'Invalid name, status, rate, or effective date' }), { status: 400 });
  }
  const { data, error } = await db.rpc('save_part_timer', {
    p_id: id, p_name: name, p_active: body.active,
    p_rate: hasRate ? body.rate : null, p_effective_from: hasRate ? body.effective_from : null,
  });
  if (error?.code === '23505') {
    return new Response(JSON.stringify({ error: 'Name or rate effective date already exists' }), { status: 409 });
  }
  if (error?.code === 'P0002') return new Response(JSON.stringify({ error: 'Part-timer not found' }), { status: 404 });
  if (error) return serverError(error.message);
  return ok({ part_timer: data });
};
