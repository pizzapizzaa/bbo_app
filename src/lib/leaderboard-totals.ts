import { db } from './db';
import { fetchAllPages } from './paginate';
import { GRADE_POINTS } from './leaderboard-grades';

export interface LeaderboardTotal {
  customer_id: string;
  total: number;
  sends: number;
  signed: number;
}

export function scoreLeaderboardSends(sends: { customer_id: string; grade: string; submission_id: string | null }[]): LeaderboardTotal[] {
  const totals = new Map<string, LeaderboardTotal>();
  for (const row of sends) {
    if (!Object.prototype.hasOwnProperty.call(GRADE_POINTS, row.grade)) {
      throw new Error(`Unknown leaderboard send grade: ${row.grade}`);
    }
    const entry = totals.get(row.customer_id) ?? { customer_id: row.customer_id, total: 0, sends: 0, signed: 0 };
    entry.total += GRADE_POINTS[row.grade];
    entry.sends++;
    if (row.submission_id) entry.signed++;
    totals.set(row.customer_id, entry);
  }
  return Array.from(totals.values());
}

export async function fetchLeaderboardTotals(start: string | null = null, end: string | null = null) {
  const result = await fetchAllPages((from, to) => {
    let query = db.from('leaderboard_effective_sends').select('customer_id, grade, submission_id').eq('removed', false).order('id');
    if (start) query = query.gte('logged_at', start);
    if (end) query = query.lt('logged_at', end);
    return query.range(from, to);
  });
  if (result.error) return result;
  return { data: scoreLeaderboardSends(result.data), error: null };
}
