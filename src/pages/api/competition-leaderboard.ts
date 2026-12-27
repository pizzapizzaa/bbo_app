export const prerender = false;

import type { APIRoute } from 'astro';
import { authFromRequest, forbidden, ok, serverError, unauthorized } from '../../lib/auth';
import { loadCompetitionPeriod, parseCompetitionSelection } from '../../lib/competition-period-data';
import { db } from '../../lib/db';
import { fetchAllPages } from '../../lib/paginate';
import {
  COMPETITION_CATEGORIES,
  COMPETITION_DIVISIONS,
} from '../../lib/recurring-competition';

export const GET: APIRoute = async ({ request, url }) => {
  const auth = await authFromRequest(request);
  if (!auth) return unauthorized();
  if (auth.role !== 'admin' && auth.role !== 'staff') return forbidden();

  try {
    const asOf = new Date();
    const selection = parseCompetitionSelection(url, asOf);
    if ('error' in selection) {
      return new Response(JSON.stringify({ error: selection.error }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const loaded = await loadCompetitionPeriod(selection, asOf);
    const customerIds = [...new Set(COMPETITION_CATEGORIES.flatMap(category =>
      COMPETITION_DIVISIONS.flatMap(division =>
        loaded.period.groups[category][division].map(entry => entry.customer_id))))];
    let nameByCustomer = new Map<string, string>();
    if (customerIds.length) {
      const { data, error } = await fetchAllPages((from, to) =>
        db.from('customers')
          .select('id, full_name')
          .in('id', customerIds)
          .order('id')
          .range(from, to));
      if (error) return serverError(error);
      nameByCustomer = new Map(data.map((row: { id: string; full_name: string }) => [row.id, row.full_name]));
    }

    const period = {
      ...loaded.period,
      groups: Object.fromEntries(COMPETITION_CATEGORIES.map(category => [
        category,
        Object.fromEntries(COMPETITION_DIVISIONS.map(division => [
          division,
          loaded.period.groups[category][division].map(entry => ({
            ...entry,
            customer_name: nameByCustomer.get(entry.customer_id) ?? 'Customer record unavailable',
          })),
        ])),
      ])),
    };
    const response = ok({
      as_of: asOf.toISOString(),
      correction_policy: 'Closed periods are recalculated from effective send records, including corrections and removals.',
      period,
    });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    return serverError(error);
  }
};
