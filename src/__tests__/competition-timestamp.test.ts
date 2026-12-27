import { describe, expect, it, vi } from 'vitest';
import { makeBuilder } from './_utils';

const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../lib/db', () => ({ db: { from: mockFrom } }));

import { loadCompetitionPeriod } from '../lib/competition-period-data';
import {
  competitionPeriodStatus,
  competitionTimestampMicros,
  competitionWindow,
  recurringCompetitionRankings,
  type CompetitionAssignment,
  type CompetitionSend,
} from '../lib/recurring-competition';

const customer = '00000000-0000-0000-0000-000000000001';
const window = competitionWindow({ key: 'monthly', year: 2026, month: 3 });
const asOf = new Date('2026-03-20T00:00:00.000Z');
const assignment: CompetitionAssignment = {
  customer_id: customer,
  registration_id: 'episode',
  category: 'beginner',
  division: 'female',
  registered_at: '2026-03-01T00:00:00Z',
  effective_from: '2026-03-01T00:00:00Z',
  effective_to: null,
};
const signed = (logged_at: string): CompetitionSend => ({
  customer_id: customer, grade: 'V0', logged_at, submission_id: 'signed',
});

describe('precise competition timestamps', () => {
  it('normalizes timezone offsets and all PostgreSQL fractional digits without losing microseconds', () => {
    const instant = competitionTimestampMicros('2026-03-10T12:00:00.123900Z');
    expect(instant).toBe(competitionTimestampMicros('2026-03-10 19:00:00.1239+07'));
    expect(instant).toBe(competitionTimestampMicros('2026-03-10T06:30:00.123900-05:30'));
    expect(instant).toBe(competitionTimestampMicros('2026-03-10T17:45:00.123900+0545'));
    expect(competitionTimestampMicros('2026-03-10T12:00:00.123901+00:00')! - instant!).toBe(BigInt(1));
    expect(competitionTimestampMicros('2026-03-10T12:00:00.1Z'))
      .toBe(competitionTimestampMicros('2026-03-10T12:00:00.100000Z'));
    expect(competitionTimestampMicros('2026-03-10T12:00:00Z'))
      .toBe(competitionTimestampMicros('2026-03-10T12:00:00.000000+00'));
  });

  it('fails closed for malformed, ambiguous or non-PostgreSQL-precision timestamps', () => {
    for (const value of [
      '2026-03-10T12:00:00',
      '2026-02-30T12:00:00Z',
      '2026-03-10T12:00:00.1234567Z',
      '2026-03-10T12:00:00+16:00',
      'not a timestamp',
    ]) expect(competitionTimestampMicros(value)).toBeNull();
    const result = recurringCompetitionRankings(
      [{ ...assignment, effective_to: 'invalid' }],
      [signed('2026-03-10T12:00:00Z')],
      [],
      window,
      'current',
      window.start,
      asOf,
    );
    expect(result.groups.beginner.female).toEqual([]);
    expect(competitionPeriodStatus(window, 'invalid', asOf)).toBe('unavailable');
  });

  it('uses inclusive registration/start and exclusive assignment/end at exact microsecond boundaries', () => {
    const change = '2026-03-10T12:00:00.123900Z';
    const assignments: CompetitionAssignment[] = [
      { ...assignment, registered_at: change, effective_from: change, effective_to: '2026-03-10T19:00:00.123902+07:00' },
      { ...assignment, registered_at: change, effective_from: '2026-03-10T12:00:00.123902Z', category: 'open' },
    ];
    const result = recurringCompetitionRankings(
      assignments,
      [
        signed('2026-03-10T19:00:00.123899+07:00'),
        signed('2026-03-10T06:30:00.123900-05:30'),
        signed('2026-03-10T12:00:00.123901Z'),
        signed('2026-03-10T12:00:00.123902Z'),
      ],
      [],
      window,
      'current',
      window.start,
      asOf,
    );
    expect(result.groups.beginner.female[0]).toMatchObject({ total: 20, sends: 2 });
    expect(result.groups.open.female[0]).toMatchObject({ total: 10, sends: 1 });
  });

  it('applies sub-millisecond history cutoff and current as-of boundaries', () => {
    const cutoff = '2026-03-01T00:00:00.123900Z';
    const result = recurringCompetitionRankings(
      [assignment],
      [
        signed('2026-03-01T00:00:00.123899Z'),
        signed('2026-03-01T07:00:00.123900+07:00'),
        signed('2026-03-20T00:00:00.000000Z'),
      ],
      [],
      window,
      'partial',
      cutoff,
      asOf,
    );
    expect(result.groups.beginner.female[0]).toMatchObject({ total: 10, sends: 1 });
    expect(competitionPeriodStatus(window, '2026-03-01T00:00:00.123900Z', asOf)).toBe('partial');
    expect(competitionPeriodStatus(window, '2026-03-31T17:00:00.000001Z', asOf)).toBe('unavailable');
  });

  it('marks a cutoff one microsecond after period start partial and queries from that exact cutoff', async () => {
    const cutoff = '2026-03-01T00:00:00.000001+07:00';
    const sendBuilder = makeBuilder({ data: [], error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'recurring_competition_config') {
        return makeBuilder({ data: { history_available_from: cutoff }, error: null });
      }
      if (table === 'leaderboard_effective_sends') return sendBuilder;
      return makeBuilder({ data: [], error: null });
    });
    const result = await loadCompetitionPeriod({ key: 'monthly', year: 2026, month: 3 }, asOf);
    expect(result.status).toBe('partial');
    expect(sendBuilder.gte).toHaveBeenCalledWith('logged_at', cutoff);
  });
});
