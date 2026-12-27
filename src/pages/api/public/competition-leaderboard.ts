export const prerender = false;

import type { APIRoute } from 'astro';
import { ok, serverError } from '../../../lib/auth';
import { loadCompetitionPeriod, parseCompetitionSelection } from '../../../lib/competition-period-data';
import { db } from '../../../lib/db';
import { fetchAllPages } from '../../../lib/paginate';
import {
  COMPETITION_CATEGORIES,
  COMPETITION_DIVISIONS,
  type PublicCompetitionGroups,
} from '../../../lib/recurring-competition';

const badRequest = (error: string) => new Response(JSON.stringify({ error }), {
  status: 400,
  headers: { 'Content-Type': 'application/json' },
});

function visiblePublicStandings(period: Awaited<ReturnType<typeof loadCompetitionPeriod>>['period'], consented: ReadonlySet<string>) {
  const groups = Object.fromEntries(COMPETITION_CATEGORIES.map(category => [
    category,
    Object.fromEntries(COMPETITION_DIVISIONS.map(division => [
      division,
      period.groups[category][division]
        .filter(entry => consented.has(entry.customer_id))
        .map(({ customer_id: _privateId, ...publicEntry }) => publicEntry),
    ])),
  ])) as PublicCompetitionGroups;
  return { ...period, groups };
}

export const GET: APIRoute = async ({ url }) => {
  try {
    const asOf = new Date();
    const selection = parseCompetitionSelection(url, asOf);
    if ('error' in selection) return badRequest(selection.error);
    const loaded = await loadCompetitionPeriod(selection, asOf);
    let consentedCustomerIds = new Set<string>();

    if (loaded.status !== 'unavailable') {
      const { data, error } = await fetchAllPages((from, to) =>
        db.from('recurring_competition_publication_consents')
          .select('customer_id, withdrawn_at')
          .order('customer_id')
          .range(from, to));
      if (error) return serverError(error);
      consentedCustomerIds = new Set(
        data
          .filter((consent: { withdrawn_at: string | null }) => consent.withdrawn_at === null)
          .map((consent: { customer_id: string }) => consent.customer_id),
      );
    }

    const response = ok({
      as_of: asOf.toISOString(),
      correction_policy: 'Closed periods are recalculated from effective send records, including corrections and removals.',
      period: visiblePublicStandings(loaded.period, consentedCustomerIds),
    });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    return serverError(error);
  }
};
