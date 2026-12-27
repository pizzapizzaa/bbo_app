export const prerender = false;

import type { APIRoute } from 'astro';
import { authFromRequest, forbidden, ok, serverError, unauthorized } from '../../lib/auth';
import { db } from '../../lib/db';
import { isValidUUID } from '../../lib/validate';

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

export const POST: APIRoute = async ({ request }) => {
  const access = await staffAuth(request);
  if ('response' in access) return access.response;

  let body: unknown;
  try { body = await request.json(); } catch { return badRequest('Invalid JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Invalid consent record.');
  const { customer_id, consent_scope, guardian_confirmed, child_assent_confirmed } = body as Record<string, unknown>;
  if (typeof customer_id !== 'string' || !isValidUUID(customer_id)) return badRequest('Select a customer.');
  if (consent_scope !== 'adult_self' && consent_scope !== 'guardian_for_minor')
    return badRequest('Select adult self-consent or guardian consent.');
  if (typeof guardian_confirmed !== 'boolean' || typeof child_assent_confirmed !== 'boolean')
    return badRequest('Confirm the required publication-consent safeguards.');
  if (consent_scope === 'adult_self' && (guardian_confirmed || child_assent_confirmed))
    return badRequest('Adult self-consent must not be recorded as guardian consent.');
  if (consent_scope === 'guardian_for_minor' && (!guardian_confirmed || !child_assent_confirmed))
    return badRequest('Confirm guardian permission and that the child was informed and assented where appropriate.');

  try {
    const { error } = await db.rpc('grant_recurring_competition_publication_consent', {
      p_customer_id: customer_id,
      p_consent_scope: consent_scope,
      p_guardian_confirmed: guardian_confirmed,
      p_child_assent_confirmed: child_assent_confirmed,
      p_actor: access.auth.username,
    });
    if (error?.message?.includes('Register the climber')) return badRequest('Register the climber before recording publication consent.');
    if (error?.code === '23503') return badRequest('Customer not found.');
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
  if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('Invalid consent withdrawal.');
  const { customer_id } = body as Record<string, unknown>;
  if (typeof customer_id !== 'string' || !isValidUUID(customer_id)) return badRequest('Select a customer.');

  try {
    const { error } = await db.rpc('withdraw_recurring_competition_publication_consent', {
      p_customer_id: customer_id,
      p_actor: access.auth.username,
    });
    if (error) return serverError(error.message);
    return ok({ success: true });
  } catch (error) {
    return serverError(error);
  }
};
