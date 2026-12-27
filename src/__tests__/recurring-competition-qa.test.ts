import { describe, expect, it } from 'vitest';
import {
  competitionTimestampMicros,
  competitionWindow,
  recurringCompetitionRankings,
  type CompetitionAssignment,
  type CompetitionSend,
} from '../lib/recurring-competition';

const customer = '00000000-0000-0000-0000-000000000001';
const window = competitionWindow({ key: 'monthly', year: 2026, month: 3 });
const asOf = new Date('2026-03-20T00:00:00.000Z');
const cutoff = window.start;

function assignment(overrides: Partial<CompetitionAssignment> = {}): CompetitionAssignment {
  return {
    customer_id: customer,
    registration_id: 'registration-1',
    category: 'beginner',
    division: 'female',
    registered_at: '2026-03-01T00:00:00.000Z',
    effective_from: '2026-03-01T00:00:00.000Z',
    effective_to: null,
    ...overrides,
  };
}

function rankings(assignments: CompetitionAssignment[], sends: CompetitionSend[]) {
  return recurringCompetitionRankings(assignments, sends, [], window, 'current', cutoff, asOf);
}

function send(grade: string, logged_at: string, submission_id: string | null = 'signed'): CompetitionSend {
  return { customer_id: customer, grade, logged_at, submission_id };
}

describe('independent recurring competition backend checks', () => {
  it.each([
    ['2027-01-01T00:00:00.000001+07', '2026-12-31T17:00:00.000001Z'],
    ['2026-12-31T23:59:59.999999-05:30', '2027-01-01T05:29:59.999999Z'],
    ['2024-02-29T00:00:00.000001+05:45', '2024-02-28T18:15:00.000001Z'],
    ['1969-12-31T23:59:59.999999Z', '1970-01-01T06:59:59.999999+07:00'],
    ['2026-03-10T12:00:30.123456+00:00:30', '2026-03-10T12:00:00.123456Z'],
  ])('normalizes offset and date crossing %s', (input, equivalent) => {
    expect(competitionTimestampMicros(input)).not.toBeNull();
    expect(competitionTimestampMicros(input)).toBe(competitionTimestampMicros(equivalent));
  });

  it('distinguishes adjacent microseconds around the Unix epoch', () => {
    expect(competitionTimestampMicros('1969-12-31T23:59:59.999999Z')).toBe(BigInt(-1));
    expect(competitionTimestampMicros('1970-01-01T00:00:00.000001Z')).toBe(BigInt(1));
  });

  it('uses the entire published V0–V8 points scale', () => {
    const sends = Array.from({ length: 9 }, (_, i) =>
      send(`V${i}`, '2026-03-10T00:00:00.000Z'));
    expect(rankings([assignment()], sends).groups.beginner.female[0])
      .toMatchObject({ total: 950, sends: 9, signed: 9 });
  });

  it('attributes signed sends only to their active registration and category interval', () => {
    const assignments = [
      assignment({ effective_to: '2026-03-05T00:00:00.000Z' }),
      assignment({
        category: 'open',
        effective_from: '2026-03-05T00:00:00.000Z',
        effective_to: '2026-03-10T00:00:00.000Z',
      }),
      assignment({
        registration_id: 'registration-2',
        category: 'intermediate',
        division: 'male',
        registered_at: '2026-03-15T00:00:00.000Z',
        effective_from: '2026-03-15T00:00:00.000Z',
      }),
    ];
    const sends = [
      send('V0', '2026-03-04T23:59:59.999Z'),
      send('V1', '2026-03-05T00:00:00.000Z'),
      send('V8', '2026-03-10T00:00:00.000Z'),
      send('V8', '2026-03-14T00:00:00.000Z'),
      send('V2', '2026-03-15T00:00:00.000Z'),
      send('V8', '2026-03-16T00:00:00.000Z', null),
    ];
    const groups = rankings(assignments, sends).groups;
    expect(groups.beginner.female[0]).toMatchObject({ total: 10, sends: 1 });
    expect(groups.open.female[0]).toMatchObject({ total: 20, sends: 1 });
    expect(groups.intermediate.male[0]).toMatchObject({ total: 40, sends: 1 });
  });

  it('counts duplicate signed records separately, illustrating the manual deduplication limitation', () => {
    const duplicate = send('V2', '2026-03-10T00:00:00.000Z');
    expect(rankings([assignment()], [duplicate, { ...duplicate }]).groups.beginner.female[0])
      .toMatchObject({ total: 80, sends: 2 });
  });

  it('does not count a signed send that precedes registration within the same millisecond', () => {
    const result = rankings(
      [assignment({
        registered_at: '2026-03-10T12:00:00.123900Z',
        effective_from: '2026-03-10T12:00:00.123900Z',
      })],
      [send('V8', '2026-03-10T12:00:00.123100Z')],
    );
    expect(result.groups.beginner.female).toEqual([]);
  });

  it('attributes a send immediately before a microsecond category change to the prior category', () => {
    const result = rankings(
      [
        assignment({ effective_to: '2026-03-10T12:00:00.123900Z' }),
        assignment({
          category: 'open',
          effective_from: '2026-03-10T12:00:00.123900Z',
        }),
      ],
      [send('V0', '2026-03-10T12:00:00.123100Z')],
    );
    expect(result.groups.beginner.female).toHaveLength(1);
    expect(result.groups.open.female).toEqual([]);
  });
});
