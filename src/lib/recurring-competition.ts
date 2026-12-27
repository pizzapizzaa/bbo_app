import { GRADE_POINTS } from './leaderboard-grades';

export const COMPETITION_CATEGORIES = ['beginner', 'intermediate', 'open'] as const;
export const COMPETITION_DIVISIONS = ['female', 'male'] as const;
export const COMPETITION_PERIODS = ['monthly', 'quarterly', 'annual'] as const;

export type CompetitionCategory = typeof COMPETITION_CATEGORIES[number];
export type CompetitionDivision = typeof COMPETITION_DIVISIONS[number];
export type CompetitionPeriodKey = typeof COMPETITION_PERIODS[number];

export interface CompetitionSelection {
  key: CompetitionPeriodKey;
  year: number;
  month?: number;
  quarter?: number;
}

export interface CompetitionWindow extends CompetitionSelection {
  label: string;
  start: string;
  end: string;
}

export interface CompetitionAssignment {
  customer_id: string;
  registration_id: string;
  category: CompetitionCategory;
  division: CompetitionDivision;
  registered_at: string;
  effective_from: string;
  effective_to: string | null;
}

export interface CompetitionSend {
  customer_id: string;
  grade: string;
  logged_at: string;
  submission_id: string | null;
}

export interface CompetitionEntry {
  customer_id: string;
  rank: number;
  nickname: string;
  total: number;
  sends: number;
  signed: number;
}

export type PublicCompetitionEntry = Omit<CompetitionEntry, 'customer_id'>;

export type CompetitionGroups = Record<
  CompetitionCategory,
  Record<CompetitionDivision, CompetitionEntry[]>
>;

export type PublicCompetitionGroups = Record<
  CompetitionCategory,
  Record<CompetitionDivision, PublicCompetitionEntry[]>
>;

export type CompetitionPeriodStatus = 'unavailable' | 'partial' | 'current' | 'ended';

const GYM_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const GYM_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * PostgreSQL timestamptz values have microsecond precision, whereas Date.parse
 * truncates to milliseconds. Parse timezone-qualified ISO/PostgREST values as
 * integer UTC microseconds so registration, assignment and cutoff boundaries
 * retain the database's precision. Invalid or unsupported values fail closed.
 */
export function competitionTimestampMicros(value: string): bigint | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?([Zz]|([+-])(\d{2})(?::?(\d{2}))?(?::?(\d{2}))?)$/.exec(value);
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = '', zone, sign, offsetHourText, offsetMinuteText, offsetSecondText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = Number(offsetHourText ?? 0);
  const offsetMinute = Number(offsetMinuteText ?? 0);
  const offsetSecond = Number(offsetSecondText ?? 0);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31 ||
      hour > 23 || minute > 59 || second > 59 ||
      offsetHour > 15 || offsetMinute > 59 || offsetSecond > 59) return null;

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day) return null;

  const offsetSeconds = zone.toUpperCase() === 'Z'
    ? 0
    : (sign === '+' ? 1 : -1) * (offsetHour * 3600 + offsetMinute * 60 + offsetSecond);
  return BigInt(date.getTime() - offsetSeconds * 1000) * BigInt(1000)
    + BigInt(fraction.padEnd(6, '0') || '0');
}

function localDateParts(date: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: GYM_TIME_ZONE,
      year: 'numeric',
      month: 'numeric',
    }).formatToParts(date).map(part => [part.type, part.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month) };
}

/** Convert the first day of a Vietnam-local month into its UTC instant. */
function vietnamMonthStart(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1) - GYM_UTC_OFFSET_MS).toISOString();
}

function monthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: GYM_TIME_ZONE,
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, 15, 12) - GYM_UTC_OFFSET_MS));
}

export function competitionWindow(selection: CompetitionSelection): CompetitionWindow {
  const { key, year } = selection;
  if (!Number.isInteger(year) || year < 2000 || year > 9998) {
    throw new Error('Select a valid competition year.');
  }

  if (key === 'monthly') {
    const month = selection.month;
    if (!Number.isInteger(month) || month! < 1 || month! > 12) {
      throw new Error('Select a valid competition month.');
    }
    return {
      key,
      year,
      month,
      label: monthLabel(year, month!),
      start: vietnamMonthStart(year, month!),
      end: vietnamMonthStart(year, month! + 1),
    };
  }

  if (key === 'quarterly') {
    const quarter = selection.quarter;
    if (!Number.isInteger(quarter) || quarter! < 1 || quarter! > 4) {
      throw new Error('Select a valid competition quarter.');
    }
    const firstMonth = (quarter! - 1) * 3 + 1;
    return {
      key,
      year,
      quarter,
      label: `Q${quarter} ${year}`,
      start: vietnamMonthStart(year, firstMonth),
      end: vietnamMonthStart(year, firstMonth + 3),
    };
  }

  return {
    key,
    year,
    label: String(year),
    start: vietnamMonthStart(year, 1),
    end: vietnamMonthStart(year + 1, 1),
  };
}

export function currentCompetitionSelection(
  key: CompetitionPeriodKey,
  now = new Date(),
): CompetitionSelection {
  const { year, month } = localDateParts(now);
  if (key === 'monthly') return { key, year, month };
  if (key === 'quarterly') return { key, year, quarter: Math.floor((month - 1) / 3) + 1 };
  return { key, year };
}

export function shiftCompetitionSelection(
  selection: CompetitionSelection,
  amount: number,
): CompetitionSelection {
  if (!Number.isInteger(amount)) throw new Error('Period offset must be a whole number.');
  if (selection.key === 'annual') return { key: 'annual', year: selection.year + amount };
  if (selection.key === 'quarterly') {
    const date = new Date(Date.UTC(selection.year, ((selection.quarter ?? 1) - 1) * 3 + amount * 3, 1));
    return { key: 'quarterly', year: date.getUTCFullYear(), quarter: Math.floor(date.getUTCMonth() / 3) + 1 };
  }
  const date = new Date(Date.UTC(selection.year, (selection.month ?? 1) - 1 + amount, 1));
  return { key: 'monthly', year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

/** Whether advancing one period would cross the gym's current Vietnam period. */
export function nextCompetitionPeriodIsFuture(
  selection: CompetitionSelection,
  now = new Date(),
): boolean {
  const next = shiftCompetitionSelection(selection, 1);
  return competitionSelectionIsFuture(next, now);
}

/** Whether a selected period is later than the gym's current Vietnam period. */
export function competitionSelectionIsFuture(
  selection: CompetitionSelection,
  now = new Date(),
): boolean {
  const current = currentCompetitionSelection(selection.key, now);
  if (selection.key === 'annual') return selection.year > current.year;
  if (selection.key === 'quarterly') {
    return selection.year > current.year
      || (selection.year === current.year && (selection.quarter ?? 1) > (current.quarter ?? 1));
  }
  return selection.year > current.year
    || (selection.year === current.year && (selection.month ?? 1) > (current.month ?? 1));
}

export type CompetitionRequestFailureMode =
  | 'initial'
  | 'failed-switch'
  | 'stale-refresh';

/** Determines whether a failed request may retain previously rendered results. */
export function competitionRequestFailureMode(
  hasData: boolean,
  requestedSignature: string,
  renderedSignature: string,
): CompetitionRequestFailureMode {
  if (!hasData) return 'initial';
  return requestedSignature === renderedSignature ? 'stale-refresh' : 'failed-switch';
}

export function currentCompetitionWindows(now = new Date()): Record<CompetitionPeriodKey, CompetitionWindow> {
  return Object.fromEntries(
    COMPETITION_PERIODS.map(key => {
      const selection = currentCompetitionSelection(key, now);
      return [key, competitionWindow(selection)];
    }),
  ) as Record<CompetitionPeriodKey, CompetitionWindow>;
}

export function competitionPeriodStatus(
  window: CompetitionWindow,
  historyAvailableFrom: string,
  now = new Date(),
): CompetitionPeriodStatus {
  const startsAt = competitionTimestampMicros(window.start);
  const endsAt = competitionTimestampMicros(window.end);
  const trackingStartsAt = competitionTimestampMicros(historyAvailableFrom);
  if (startsAt === null || endsAt === null || trackingStartsAt === null || endsAt <= trackingStartsAt) return 'unavailable';
  if (startsAt < trackingStartsAt) return 'partial';
  if (Number.isFinite(now.getTime()) && BigInt(now.getTime()) * BigInt(1000) >= endsAt) return 'ended';
  return 'current';
}

function emptyGroups(): CompetitionGroups {
  return {
    beginner: { female: [], male: [] },
    intermediate: { female: [], male: [] },
    open: { female: [], male: [] },
  };
}

function rankEntries(entries: CompetitionEntry[]): CompetitionEntry[] {
  const sorted = entries.map(entry => ({ ...entry }))
    .sort((a, b) => b.total - a.total || a.nickname.localeCompare(b.nickname));
  sorted.forEach((entry, index) => {
    entry.rank = index > 0 && entry.total === sorted[index - 1].total
      ? sorted[index - 1].rank
      : index + 1;
  });
  return sorted;
}

/**
 * Attribute every eligible send to the assignment that was effective at its
 * logged_at time. A registration must already be active, and the send must
 * carry a staff-signoff submission_id. Publication consent is deliberately
 * not an eligibility condition: caller APIs apply visibility rules only
 * after the complete standings and ranks have been calculated.
 */
export function recurringCompetitionRankings(
  assignments: CompetitionAssignment[],
  sends: CompetitionSend[],
  nicknames: Array<{ customer_id: string; nickname: string }>,
  window: CompetitionWindow,
  status: CompetitionPeriodStatus,
  historyAvailableFrom: string,
  asOf = new Date(),
) {
  const groups = emptyGroups();
  const output = {
    label: window.label,
    key: window.key,
    year: window.year,
    ...(window.month === undefined ? {} : { month: window.month }),
    ...(window.quarter === undefined ? {} : { quarter: window.quarter }),
    start: window.start,
    end: window.end,
    status,
    history_available_from: historyAvailableFrom,
    groups,
  };
  if (status === 'unavailable') return output;

  const nicknameByCustomer = new Map(nicknames.map(row => [row.customer_id, row.nickname.trim()]));
  const windowStart = competitionTimestampMicros(window.start);
  const cutoff = competitionTimestampMicros(historyAvailableFrom);
  const windowEnd = competitionTimestampMicros(window.end);
  if (windowStart === null || cutoff === null || windowEnd === null || !Number.isFinite(asOf.getTime())) return output;
  const asOfMicros = BigInt(asOf.getTime()) * BigInt(1000);
  const start = windowStart > cutoff ? windowStart : cutoff;
  const end = windowEnd < asOfMicros ? windowEnd : asOfMicros;
  const totals = new Map<string, {
    customer_id: string;
    category: CompetitionCategory;
    division: CompetitionDivision;
    total: number;
    sends: number;
  }>();
  const assignmentsByCustomer = new Map<string, CompetitionAssignment[]>();
  for (const assignment of assignments) {
    const list = assignmentsByCustomer.get(assignment.customer_id) ?? [];
    list.push(assignment);
    assignmentsByCustomer.set(assignment.customer_id, list);
  }

  for (const send of sends) {
    if (!send.submission_id) continue;
    const loggedAt = competitionTimestampMicros(send.logged_at);
    if (loggedAt === null || loggedAt < start || loggedAt >= end) continue;
    if (!Object.prototype.hasOwnProperty.call(GRADE_POINTS, send.grade)) {
      throw new Error(`Unknown leaderboard send grade: ${send.grade}`);
    }
    const assignmentsAtSend = (assignmentsByCustomer.get(send.customer_id) ?? []).filter(assignment => {
      const registeredAt = competitionTimestampMicros(assignment.registered_at);
      const effectiveFrom = competitionTimestampMicros(assignment.effective_from);
      const effectiveTo = assignment.effective_to === null ? null : competitionTimestampMicros(assignment.effective_to);
      if (registeredAt === null || effectiveFrom === null ||
          (assignment.effective_to !== null && effectiveTo === null)) return false;
      return loggedAt >= registeredAt && loggedAt >= effectiveFrom && (effectiveTo === null || loggedAt < effectiveTo);
    });
    if (assignmentsAtSend.length > 1) {
      throw new Error(`Overlapping competition assignments for customer ${send.customer_id}.`);
    }
    const assignment = assignmentsAtSend[0];
    if (!assignment) continue;

    const key = `${send.customer_id}\u0000${assignment.category}\u0000${assignment.division}`;
    const total = totals.get(key) ?? {
      customer_id: send.customer_id,
      category: assignment.category,
      division: assignment.division,
      total: 0,
      sends: 0,
    };
    total.total += GRADE_POINTS[send.grade];
    total.sends++;
    totals.set(key, total);
  }

  for (const total of totals.values()) {
    groups[total.category][total.division].push({
      customer_id: total.customer_id,
      rank: 0,
      nickname: nicknameByCustomer.get(total.customer_id) || 'Anonymous climber',
      total: total.total,
      sends: total.sends,
      signed: total.sends,
    });
  }
  for (const category of COMPETITION_CATEGORIES) {
    for (const division of COMPETITION_DIVISIONS) {
      groups[category][division] = rankEntries(groups[category][division]);
    }
  }
  return output;
}
