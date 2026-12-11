import { db } from './db';
import { fetchAllPages } from './paginate';

export interface LeaderboardTotal {
  customer_id: string;
  total: number;
  sends: number;
  signed: number;
}

export async function fetchLeaderboardTotals(start: string | null = null, end: string | null = null) {
  const result = await fetchAllPages((from, to) =>
    db.rpc('leaderboard_send_totals', { p_start: start, p_end: end })
      .order('customer_id').range(from, to));
  if (!result.error || result.error.code !== 'PGRST202') return result;

  console.warn('Leaderboard aggregation unavailable; apply migration-leaderboard-totals.sql.');
  const fallback = await fetchAllPages((from, to) => {
    let query = db.from('leaderboard_sends').select('customer_id, points, submission_id').order('id');
    if (start) query = query.gte('logged_at', start);
    if (end) query = query.lt('logged_at', end);
    return query.range(from, to);
  });
  if (fallback.error) return fallback;
  const totals = new Map<string, LeaderboardTotal>();
  for (const row of fallback.data) {
    const entry = totals.get(row.customer_id) ?? { customer_id: row.customer_id, total: 0, sends: 0, signed: 0 };
    entry.total += row.points;
    entry.sends++;
    if (row.submission_id) entry.signed++;
    totals.set(row.customer_id, entry);
  }
  return { data: Array.from(totals.values()), error: null };
}
