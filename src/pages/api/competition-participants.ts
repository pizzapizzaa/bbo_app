export const prerender = false;

import type { APIRoute } from 'astro';
import { authFromRequest, forbidden, ok, serverError, unauthorized } from '../../lib/auth';
import { db } from '../../lib/db';
import { fetchAllPages } from '../../lib/paginate';
import { isValidUUID } from '../../lib/validate';
import { COMPETITION_CATEGORIES, COMPETITION_DIVISIONS } from '../../lib/recurring-competition';

const badRequest = (error: string) => new Response(JSON.stringify({ error }), {
  status: 400,
  headers: { 'Content-Type': 'application/json' },
});

async function staffAuth(request: Request) {
  const auth = await authFromRequest(request);
  if (!auth) return { response: unauthorized() };
  if (auth.role !== 'admin' && auth.role !== 'staff') return { response: forbidden() };
  return { auth };
}

export const GET: APIRoute = async ({ request }) => {
  const access = await staffAuth(request);
  if ('response' in access) return access.response;

  try {
    const [participants, consents] = await Promise.all([
      fetchAllPages((from, to) => db.from('recurring_competition_participants')
        .select('customer_id, category, division, registered_at, customers(full_name)')
        .order('customer_id')
        .range(from, to)),
      fetchAllPages((from, to) => db.from('recurring_competition_publication_consents')
        .select('customer_id, consent_scope, granted_at, withdrawn_at')
        .order('customer_id')
        .range(from, to)),
    ]);
    if (participants.error || consents.error) return serverError(participants.error ?? consents.error);
    const consentByCustomer = new Map(consents.data.map(row => [row.customer_id, row]));
    const rows = participants.data.map(row => ({
      ...row,
      publication_consent: consentByCustomer.get(row.customer_id) ?? null,
    }));
    const response = ok({ participants: rows });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    return serverError(error);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const access = await staffAuth(request);
  if ('response' in access) return access.response;

  let body: unknown;
  try { body = await request.json(); } catch { return badRequest('Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Invalid participant.');

  const { customer_id, category, division } = body as Record<string, unknown>;
  if (typeof customer_id !== 'string' || !isValidUUID(customer_id)) return badRequest('Select a customer.');
  if (typeof category !== 'string' || !(COMPETITION_CATEGORIES as readonly string[]).includes(category))
    return badRequest('Select a valid competition category.');
  if (typeof division !== 'string' || !(COMPETITION_DIVISIONS as readonly string[]).includes(division))
    return badRequest('Select a valid division.');

  try {
    const { error } = await db.rpc('set_recurring_competition_assignment', {
      p_customer_id: customer_id,
      p_category: category,
      p_division: division,
      p_actor: access.auth.username,
    });
    if (error?.code === '23503') return badRequest('Customer not found.');
    if (error?.code === '23505') return badRequest('The participant assignment changed. Refresh and try again.');
    if (error) return serverError(error.message);
    return ok({ success: true });
  } catch (error) {
    return serverError(error);
  }
};

export const DELETE: APIRoute = async ({ request }) => {
  const access = await staffAuth(request);
  if ('response' in access) return access.response;

  let body: unknown;
  try { body = await request.json(); } catch { return badRequest('Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Invalid participant.');
  const { customer_id } = body as Record<string, unknown>;
  if (typeof customer_id !== 'string' || !isValidUUID(customer_id)) return badRequest('Select a customer.');

  try {
    const { error } = await db.rpc('end_recurring_competition_registration', {
      p_customer_id: customer_id,
      p_actor: access.auth.username,
    });
    if (error) return serverError(error.message);
    return ok({ success: true });
  } catch (error) {
    return serverError(error);
  }
};
