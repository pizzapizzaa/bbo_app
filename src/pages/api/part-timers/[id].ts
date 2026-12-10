export const prerender = false;

import type { APIRoute } from 'astro';
import { authFromRequest, forbidden, ok, requireAdmin, serverError, unauthorized } from '../../../lib/auth';
import { db } from '../../../lib/db';
import { isValidUUID } from '../../../lib/validate';

export const DELETE: APIRoute = async ({ params, request }) => {
  if (!await requireAdmin(request)) {
    return await authFromRequest(request) ? forbidden('Only admins can edit the roster.') : unauthorized();
  }
  if (!params.id || !isValidUUID(params.id)) {
    return new Response(JSON.stringify({ error: 'Invalid id' }), { status: 400 });
  }
  const { error } = await db.rpc('delete_part_timer', { p_id: params.id });
  if (error?.code === 'P0002') return new Response(JSON.stringify({ error: 'Part-timer not found' }), { status: 404 });
  if (error) return serverError(error.message);
  return ok({ success: true });
};
