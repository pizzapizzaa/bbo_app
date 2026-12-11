export const prerender = false;

import type { APIRoute } from 'astro';
import { db } from '../../../lib/db';
import { ok, serverError } from '../../../lib/auth';
import { fetchAllPages } from '../../../lib/paginate';
import { RALLY_CUTOFF, RALLY_START, rallyRankings } from '../../../lib/xmas-rally-2026';

export const GET: APIRoute = async () => {
  try {
    const [participants, sends, nicknames] = await Promise.all([
      fetchAllPages((from, to) => db.from('xmas_rally_2026_participants')
        .select('customer_id, category, division').order('customer_id').range(from, to)),
      fetchAllPages((from, to) => db.from('leaderboard_sends')
        .select('customer_id, points, submission_id')
        .gte('logged_at', RALLY_START).lt('logged_at', RALLY_CUTOFF).order('id').range(from, to)),
      fetchAllPages((from, to) => db.from('leaderboard_nicknames')
        .select('customer_id, nickname').order('customer_id').range(from, to)),
    ]);
    const error = participants.error ?? sends.error ?? nicknames.error;
    if (error) return serverError(error.message);
    const response = ok({ rankings: rallyRankings(participants.data, sends.data, nicknames.data) });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    return serverError(error);
  }
};
