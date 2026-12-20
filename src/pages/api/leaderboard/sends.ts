export const prerender = false;

import type { APIRoute } from 'astro';
import { authFromRequest, forbidden, ok, serverError, unauthorized } from '../../../lib/auth';
import { db } from '../../../lib/db';
import { fetchAllPages } from '../../../lib/paginate';
import { isValidDate, isValidUUID } from '../../../lib/validate';
import { GRADES, isWall, parseGymDateTime } from '../../../lib/wall-config';

const badRequest = (error: string) => new Response(JSON.stringify({ error }), {
  status: 400, headers: { 'Content-Type': 'application/json' },
});

export const GET: APIRoute = async ({ request }) => {
  const auth = await authFromRequest(request);
  if (!auth) return unauthorized();
  if (auth.role !== 'admin') return forbidden();
  try {
    const [customers, sends] = await Promise.all([
      fetchAllPages((from, to) => db.from('customers')
        .select('id, full_name').order('id').range(from, to)),
      fetchAllPages((from, to) => db.from('leaderboard_effective_sends')
        .select('id, customer_id, wall, grade, logged_at, submission_id, removed, correction_reason, corrected_by, corrected_at')
        .order('id').range(from, to)),
    ]);
    if (customers.error || sends.error) return serverError(customers.error ?? sends.error);
    const response = ok({ customers: customers.data, sends: sends.data });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    return serverError(error);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const auth = await authFromRequest(request);
  if (!auth) return unauthorized();
  if (auth.role !== 'admin') return forbidden();
  let body: unknown;
  try { body = await request.json(); } catch { return badRequest('Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Invalid send.');
  const { send_id, customer_id, wall, grade, logged_at, removed, reason, sends, grid } = body as Record<string, unknown>;
  if (typeof customer_id !== 'string' || !isValidUUID(customer_id)) return badRequest('Select a customer.');
  const iso = typeof logged_at === 'string'
    ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.exec(logged_at)
    : null;
  const validIso = iso && isValidDate(iso[1]) && Number(iso[2]) < 24 && Number(iso[3]) < 60
    && Number(iso[4]) < 60 && Number.isFinite(Date.parse(logged_at as string));
  const date = validIso ? logged_at : parseGymDateTime(logged_at);
  if (!date) return badRequest('Enter a valid Vietnam date and time.');
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000)
    return badRequest('Enter a reason of up to 1000 characters.');
  try {
    if (grid !== undefined) {
      if (!Array.isArray(grid) || grid.length < 1 || grid.length > 54) return badRequest('Enter valid table changes.');
      const cells = new Set<string>();
      const ids = new Set<string>();
      for (const entry of grid) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return badRequest('Invalid table entry.');
        const { wall, grade, previous, count, remove_ids } = entry as Record<string, unknown>;
        if (typeof wall !== 'string' || !isWall(wall) || typeof grade !== 'string'
          || !(GRADES as readonly string[]).includes(grade)
          || typeof previous !== 'number' || !Number.isSafeInteger(previous) || previous < 0
          || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count - previous > 50
          || count === previous || !Array.isArray(remove_ids) || remove_ids.length !== Math.max(0, previous - count))
          return badRequest('Invalid table entry.');
        const key = `${wall}:${grade}`;
        if (cells.has(key)) return badRequest('Each wall and grade may appear only once.');
        cells.add(key);
        for (const id of remove_ids) {
          if (typeof id !== 'string' || !isValidUUID(id) || ids.has(id)) return badRequest('Invalid send selection.');
          ids.add(id);
        }
      }
      const { data, error } = await db.rpc('admin_set_leaderboard_grid', {
        p_customer_id: customer_id, p_grid: grid, p_logged_at: date,
        p_reason: reason.trim(), p_actor: auth.username,
      });
      if (error?.message === 'Leaderboard sends changed. Refresh and try again.') {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 409, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (error) return serverError(error);
      return ok({ count: data });
    }
    if (sends !== undefined) {
      if (!Array.isArray(sends) || sends.length < 1 || sends.length > 54) return badRequest('Enter at least one valid send.');
      const seen = new Set<string>();
      for (const entry of sends) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return badRequest('Invalid send entry.');
        const { wall, grade, count } = entry as Record<string, unknown>;
        if (typeof wall !== 'string' || !isWall(wall) || typeof grade !== 'string'
          || !(GRADES as readonly string[]).includes(grade) || typeof count !== 'number'
          || !Number.isInteger(count) || count < 1 || count > 50)
          return badRequest('Each wall and grade must have a count from 1 to 50.');
        const key = `${wall}:${grade}`;
        if (seen.has(key)) return badRequest('Each wall and grade may appear only once.');
        seen.add(key);
      }
      const { data, error } = await db.rpc('admin_add_leaderboard_sends', {
        p_customer_id: customer_id, p_sends: sends, p_logged_at: date,
        p_reason: reason.trim(), p_actor: auth.username,
      });
      if (error) return serverError(error);
      return ok({ count: data });
    }
    if (send_id !== null && (typeof send_id !== 'string' || !isValidUUID(send_id))) return badRequest('Invalid send.');
    if (typeof wall !== 'string' || !isWall(wall)) return badRequest('Select a valid wall.');
    if (typeof grade !== 'string' || !(GRADES as readonly string[]).includes(grade)) return badRequest('Select a valid grade.');
    if (typeof removed !== 'boolean' || (send_id === null && removed)) return badRequest('Invalid send status.');
    const { data, error } = await db.rpc('admin_correct_leaderboard_send', {
      p_send_id: send_id, p_customer_id: customer_id, p_wall: wall, p_grade: grade,
      p_logged_at: date, p_removed: removed, p_reason: reason.trim(), p_actor: auth.username,
    });
    if (error?.message === 'Send not found') return badRequest('Send not found for this customer.');
    if (error) return serverError(error);
    return ok({ id: data });
  } catch (error) {
    return serverError(error);
  }
};
