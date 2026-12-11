export const prerender = false;

import type { APIRoute } from 'astro';
import { db } from '../../lib/db';
import { authFromRequest, ok, serverError, unauthorized } from '../../lib/auth';
import { fetchAllPages } from '../../lib/paginate';
import { isValidUUID } from '../../lib/validate';
import { RALLY_CATEGORIES, RALLY_DIVISIONS } from '../../lib/xmas-rally-2026';

const badRequest = (error: string) => new Response(JSON.stringify({ error }), {
  status: 400, headers: { 'Content-Type': 'application/json' },
});

export const GET: APIRoute = async ({ request }) => {
  if (!await authFromRequest(request)) return unauthorized();
  try {
    const { data, error } = await fetchAllPages((from, to) =>
      db.from('xmas_rally_2026_participants')
        .select('customer_id, category, division, customers(full_name)')
        .order('customer_id').range(from, to));
    if (error) return serverError(error.message);
    const response = ok({ participants: data });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    return serverError(error);
  }
};

export const POST: APIRoute = async ({ request }) => {
  if (!await authFromRequest(request)) return unauthorized();
  let body: unknown;
  try { body = await request.json(); } catch { return badRequest('Invalid JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Invalid participant.');
  const { customer_id, category, division } = body as Record<string, unknown>;
  if (typeof customer_id !== 'string' || !isValidUUID(customer_id)) return badRequest('Select a customer.');
  if (typeof category !== 'string' || !(RALLY_CATEGORIES as readonly string[]).includes(category))
    return badRequest('Select a valid category.');
  if (typeof division !== 'string' || !(RALLY_DIVISIONS as readonly string[]).includes(division))
    return badRequest('Select a valid division.');
  try {
    const { error } = await db.from('xmas_rally_2026_participants')
      .upsert({ customer_id, category, division }, { onConflict: 'customer_id' });
    if (error?.code === '23503') return badRequest('Customer not found.');
    if (error) return serverError(error.message);
    return ok({ success: true });
  } catch (error) {
    return serverError(error);
  }
};

export const DELETE: APIRoute = async ({ request }) => {
  if (!await authFromRequest(request)) return unauthorized();
  let body: unknown;
  try { body = await request.json(); } catch { return badRequest('Invalid JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Invalid participant.');
  const { customer_id } = body as Record<string, unknown>;
  if (typeof customer_id !== 'string' || !isValidUUID(customer_id)) return badRequest('Select a customer.');
  try {
    const { error } = await db.from('xmas_rally_2026_participants').delete().eq('customer_id', customer_id);
    if (error) return serverError(error.message);
    return ok({ success: true });
  } catch (error) {
    return serverError(error);
  }
};
