import { db } from './db';
import { fetchAllPages } from './paginate';
import {
  COMPETITION_PERIODS,
  competitionPeriodStatus,
  competitionTimestampMicros,
  competitionWindow,
  currentCompetitionSelection,
  recurringCompetitionRankings,
  type CompetitionPeriodKey,
  type CompetitionSelection,
} from './recurring-competition';

export type CompetitionSelectionResult = CompetitionSelection | { error: string };

export function parseCompetitionSelection(url: URL, now: Date): CompetitionSelectionResult {
  const rawKey = url.searchParams.get('period') ?? 'monthly';
  if (!(COMPETITION_PERIODS as readonly string[]).includes(rawKey)) {
    return { error: 'Select monthly, quarterly, or annual standings.' };
  }
  const key = rawKey as CompetitionPeriodKey;
  const current = currentCompetitionSelection(key, now);
  let selection: CompetitionSelection;
  if (!url.searchParams.has('year') && !url.searchParams.has('month') && !url.searchParams.has('quarter')) {
    selection = current;
  } else {
    const rawYear = url.searchParams.get('year');
    if (!rawYear || !/^\d{4}$/.test(rawYear)) return { error: 'Select a valid competition year.' };
    const year = Number(rawYear);
    if (year < 2000 || year > 9998) return { error: 'Select a valid competition year.' };
    const numberParam = (name: string) => {
      const raw = url.searchParams.get(name);
      return raw && /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
    };
    if (key === 'monthly') {
      const month = numberParam('month');
      if (!Number.isInteger(month) || month < 1 || month > 12)
        return { error: 'Select a valid competition month.' };
      selection = { key, year, month };
    } else if (key === 'quarterly') {
      const quarter = numberParam('quarter');
      if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4)
        return { error: 'Select a valid competition quarter.' };
      selection = { key, year, quarter };
    } else {
      selection = { key, year };
    }
  }

  try {
    const window = competitionWindow(selection);
    const currentWindow = competitionWindow(current);
    if (Date.parse(window.start) > Date.parse(currentWindow.start)) {
      return { error: 'Future competition periods are not available.' };
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Select a valid competition period.' };
  }
  return selection;
}

export async function loadCompetitionPeriod(selection: CompetitionSelection, asOf: Date) {
  const window = competitionWindow(selection);
  const { data: config, error: configError } = await db
    .from('recurring_competition_config')
    .select('history_available_from')
    .eq('id', 1)
    .maybeSingle();
  if (configError) throw configError;
  if (!config?.history_available_from) throw new Error('Competition history cutoff is not configured.');
  const historyAvailableFrom = String(config.history_available_from);
  const status = competitionPeriodStatus(window, historyAvailableFrom, asOf);

  if (status === 'unavailable') {
    return {
      historyAvailableFrom,
      status,
      period: recurringCompetitionRankings(
        [], [], [], window, status, historyAvailableFrom, asOf,
      ),
    };
  }

  // Both values were validated by competitionPeriodStatus above. Compare
  // without truncating the persisted cutoff to milliseconds.
  const queryStart = competitionTimestampMicros(window.start)! < competitionTimestampMicros(historyAvailableFrom)!
    ? historyAvailableFrom
    : window.start;
  const queryEnd = Date.parse(window.end) > asOf.getTime()
    ? asOf.toISOString()
    : window.end;

  const [assignments, sends, nicknames] = await Promise.all([
    fetchAllPages((from, to) => db.from('recurring_competition_assignment_history')
      .select('customer_id, registration_id, category, division, registered_at, effective_from, effective_to')
      .order('effective_from')
      .range(from, to)),
    fetchAllPages((from, to) => db.from('leaderboard_effective_sends')
      .select('customer_id, grade, logged_at, submission_id')
      .eq('removed', false)
      .not('submission_id', 'is', null)
      .gte('logged_at', queryStart)
      .lt('logged_at', queryEnd)
      .order('id')
      .range(from, to)),
    fetchAllPages((from, to) => db.from('leaderboard_nicknames')
      .select('customer_id, nickname')
      .order('customer_id')
      .range(from, to)),
  ]);

  const error = assignments.error ?? sends.error ?? nicknames.error;
  if (error) throw error;
  return {
    historyAvailableFrom,
    status,
    period: recurringCompetitionRankings(
      assignments.data,
      sends.data,
      nicknames.data,
      window,
      status,
      historyAvailableFrom,
      asOf,
    ),
  };
}
