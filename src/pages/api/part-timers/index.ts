export const prerender = false;

import type { APIRoute } from 'astro';
import { authFromRequest, ok, serverError, unauthorized } from '../../../lib/auth';
import { fetchPartTimerRates, fetchPartTimers } from '../../../lib/part-timers';

export const GET: APIRoute = async ({ request }) => {
  const auth = await authFromRequest(request);
  if (!auth) return unauthorized();
  try {
    const roster = await fetchPartTimers();
    return ok(auth.role === 'admin'
      ? { roster, rates: await fetchPartTimerRates() }
      : { roster });
  } catch (error) {
    return serverError(error instanceof Error ? error.message : 'Unable to load part-timer roster');
  }
};
