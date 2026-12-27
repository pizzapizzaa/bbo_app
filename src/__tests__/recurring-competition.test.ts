import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeBuilder } from './_utils';

const mockFrom = vi.hoisted(() => vi.fn());
const mockRpc = vi.hoisted(() => vi.fn());
const mockAuth = vi.hoisted(() => vi.fn());

vi.mock('../lib/db', () => ({ db: { from: mockFrom, rpc: mockRpc } }));
vi.mock('../lib/auth', async original => ({
  ...await original<typeof import('../lib/auth')>(),
  authFromRequest: mockAuth,
}));

import {
  COMPETITION_CATEGORIES,
  COMPETITION_DIVISIONS,
  competitionPeriodStatus,
  competitionSelectionIsFuture,
  competitionRequestFailureMode,
  competitionWindow,
  currentCompetitionSelection,
  nextCompetitionPeriodIsFuture,
  recurringCompetitionRankings,
  shiftCompetitionSelection,
  type CompetitionAssignment,
  type CompetitionSend,
} from '../lib/recurring-competition';
import { GET as publicLeaderboard } from '../pages/api/public/competition-leaderboard';
import { GET as staffLeaderboard } from '../pages/api/competition-leaderboard';
import { DELETE as removeParticipant, GET as getParticipants, POST as saveParticipant } from '../pages/api/competition-participants';
import { DELETE as withdrawConsent, POST as recordConsent } from '../pages/api/competition-publication-consent';

const A = 'aaaa0000-0000-0000-0000-000000000001';
const B = 'bbbb0000-0000-0000-0000-000000000002';
const C = 'cccc0000-0000-0000-0000-000000000003';
const REG_A = '11110000-0000-0000-0000-000000000001';
const request = (method: string, body?: unknown, path = '/api/competition-participants') => ({
  request: new Request(`http://localhost${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }),
}) as any;

function assignment(overrides: Partial<CompetitionAssignment> = {}): CompetitionAssignment {
  return {
    customer_id: A,
    registration_id: REG_A,
    category: 'beginner',
    division: 'female',
    registered_at: '2026-01-01T00:00:00.000Z',
    effective_from: '2026-01-01T00:00:00.000Z',
    effective_to: null,
    ...overrides,
  };
}

function send(customer_id: string, grade: string, logged_at: string, submission_id: string | null): CompetitionSend {
  return { customer_id, grade, logged_at, submission_id };
}

beforeEach(() => {
  mockFrom.mockReset();
  mockFrom.mockImplementation(() => makeBuilder());
  mockRpc.mockReset();
  mockRpc.mockResolvedValue({ data: true, error: null });
  mockAuth.mockResolvedValue({ username: 'staff-one', role: 'staff' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('recurring competition period navigation and eligibility', () => {
  it('only enables Next when the next period is not in the future', () => {
    const now = new Date('2026-12-26T12:00:00.000Z');
    expect(nextCompetitionPeriodIsFuture({ key: 'monthly', year: 2026, month: 12 }, now)).toBe(true);
    expect(nextCompetitionPeriodIsFuture({ key: 'monthly', year: 2026, month: 11 }, now)).toBe(false);
    expect(nextCompetitionPeriodIsFuture({ key: 'quarterly', year: 2026, quarter: 4 }, now)).toBe(true);
    expect(nextCompetitionPeriodIsFuture({ key: 'quarterly', year: 2026, quarter: 3 }, now)).toBe(false);
    expect(nextCompetitionPeriodIsFuture({ key: 'annual', year: 2026 }, now)).toBe(true);
    expect(nextCompetitionPeriodIsFuture({ key: 'annual', year: 2025 }, now)).toBe(false);
  });

  it('prevents future navigation before and during network loading', () => {
    const now = new Date('2026-12-26T12:00:00.000Z');
    expect(competitionSelectionIsFuture({ key: 'monthly', year: 2027, month: 1 }, now)).toBe(true);
    expect(competitionSelectionIsFuture({ key: 'quarterly', year: 2027, quarter: 1 }, now)).toBe(true);
    expect(competitionSelectionIsFuture({ key: 'annual', year: 2027 }, now)).toBe(true);
    expect(competitionSelectionIsFuture({ key: 'monthly', year: 2026, month: 12 }, now)).toBe(false);
  });

  it('distinguishes an initial failure, failed switch, and stale refresh', () => {
    expect(competitionRequestFailureMode(false, 'quarterly-2026', '')).toBe('initial');
    expect(competitionRequestFailureMode(true, 'quarterly-2026', 'annual-2026')).toBe('failed-switch');
    expect(competitionRequestFailureMode(true, 'monthly-2026-12-', 'monthly-2026-12-')).toBe('stale-refresh');
  });

  it('uses Vietnam calendar windows and navigates across year boundaries', () => {
    const month = competitionWindow({ key: 'monthly', year: 2026, month: 3 });
    expect(month).toMatchObject({
      label: 'March 2026',
      start: '2026-02-28T17:00:00.000Z',
      end: '2026-03-31T17:00:00.000Z',
    });
    expect(competitionWindow({ key: 'quarterly', year: 2026, quarter: 1 })).toMatchObject({
      label: 'Q1 2026',
      start: '2025-12-31T17:00:00.000Z',
      end: '2026-03-31T17:00:00.000Z',
    });
    expect(shiftCompetitionSelection({ key: 'monthly', year: 2027, month: 1 }, -1))
      .toEqual({ key: 'monthly', year: 2026, month: 12 });
    expect(shiftCompetitionSelection({ key: 'quarterly', year: 2027, quarter: 1 }, -1))
      .toEqual({ key: 'quarterly', year: 2026, quarter: 4 });
    expect(currentCompetitionSelection('quarterly', new Date('2026-03-31T17:00:00.000Z')))
      .toEqual({ key: 'quarterly', year: 2026, quarter: 2 });
  });

  it('keeps December, Q4, and annual windows on exact Vietnam-local calendar boundaries', () => {
    expect(competitionWindow({ key: 'monthly', year: 2026, month: 12 })).toMatchObject({
      start: '2026-11-30T17:00:00.000Z',
      end: '2026-12-31T17:00:00.000Z',
    });
    expect(competitionWindow({ key: 'quarterly', year: 2026, quarter: 4 })).toMatchObject({
      start: '2026-09-30T17:00:00.000Z',
      end: '2026-12-31T17:00:00.000Z',
    });
    expect(competitionWindow({ key: 'annual', year: 2026 })).toMatchObject({
      start: '2025-12-31T17:00:00.000Z',
      end: '2026-12-31T17:00:00.000Z',
    });
    expect(shiftCompetitionSelection({ key: 'annual', year: 2026 }, -1))
      .toEqual({ key: 'annual', year: 2025 });
  });

  it('includes sends at a period start, excludes sends before it and at its exclusive end', () => {
    const window = competitionWindow({ key: 'monthly', year: 2026, month: 1 });
    const result = recurringCompetitionRankings(
      [assignment({
        registered_at: window.start,
        effective_from: window.start,
      })],
      [
        send(A, 'V8', '2025-12-31T16:59:59.999Z', 'before-period'),
        send(A, 'V0', window.start, 'at-period-start'),
        send(A, 'V1', '2026-01-31T16:59:59.999Z', 'before-period-end'),
        send(A, 'V8', window.end, 'at-exclusive-period-end'),
      ],
      [{ customer_id: A, nickname: 'Boundary climber' }],
      window,
      'ended',
      '2025-12-31T17:00:00.000Z',
      new Date('2026-02-01T00:00:00.000Z'),
    );

    expect(result.groups.beginner.female).toEqual([
      { customer_id: A, rank: 1, nickname: 'Boundary climber', total: 30, sends: 2, signed: 2 },
    ]);
  });

  it('marks pre-history periods unavailable and overlapping rollout periods partial', () => {
    const availableFrom = '2026-12-20T00:00:00.000Z';
    const now = new Date('2026-12-26T00:00:00.000Z');
    expect(competitionPeriodStatus(
      competitionWindow({ key: 'monthly', year: 2026, month: 11 }),
      availableFrom,
      now,
    )).toBe('unavailable');
    expect(competitionPeriodStatus(
      competitionWindow({ key: 'monthly', year: 2026, month: 12 }),
      availableFrom,
      now,
    )).toBe('partial');
    expect(competitionPeriodStatus(
      competitionWindow({ key: 'annual', year: 2027 }),
      availableFrom,
      now,
    )).toBe('current');
  });

  it('ranks competition-eligible sends by their effective assignment without making consent an eligibility rule', () => {
    const window = competitionWindow({ key: 'quarterly', year: 2026, quarter: 1 });
    const assignments = [
      assignment({
        category: 'beginner',
        registered_at: '2026-01-10T00:00:00.000Z',
        effective_from: '2026-01-10T00:00:00.000Z',
        effective_to: '2026-02-01T00:00:00.000Z',
      }),
      assignment({
        category: 'intermediate',
        registered_at: '2026-01-10T00:00:00.000Z',
        effective_from: '2026-02-01T00:00:00.000Z',
        effective_to: '2026-02-10T00:00:00.000Z',
      }),
      assignment({
        customer_id: B,
        registration_id: '22220000-0000-0000-0000-000000000002',
        category: 'open',
        division: 'male',
      }),
      assignment({
        customer_id: C,
        registration_id: '33330000-0000-0000-0000-000000000003',
        category: 'open',
        division: 'female',
      }),
    ];
    const sends = [
      send(A, 'V0', '2026-01-09T23:59:59.999Z', 'pre-registration'),
      send(A, 'V0', '2026-01-15T12:00:00.000Z', 'signed-beginner'),
      send(A, 'V8', '2026-01-16T12:00:00.000Z', null),
      send(A, 'V1', '2026-02-01T00:00:00.000Z', 'signed-intermediate'),
      send(A, 'V2', '2026-03-20T12:00:00.000Z', 'after-cutoff-registration-ended'),
      send(B, 'V2', '2026-02-10T12:00:00.000Z', 'no-consent'),
    ];
    const now = new Date('2026-03-25T00:00:00.000Z');
    const result = recurringCompetitionRankings(
      assignments,
      sends,
      [{ customer_id: A, nickname: 'Climber A' }],
      window,
      'current',
      '2025-12-31T17:00:00.000Z',
      now,
    );

    expect(result.groups.beginner.female).toEqual([
      { customer_id: A, rank: 1, nickname: 'Climber A', total: 10, sends: 1, signed: 1 },
    ]);
    expect(result.groups.intermediate.female).toEqual([
      { customer_id: A, rank: 1, nickname: 'Climber A', total: 20, sends: 1, signed: 1 },
    ]);
    expect(result.groups.open.male).toEqual([
      { customer_id: B, rank: 1, nickname: 'Anonymous climber', total: 40, sends: 1, signed: 1 },
    ]);
    expect(result.groups.open.female).toEqual([]);
  });

  it('does not create zero-send podium entries and shares ties among eligible climbers', () => {
    const window = competitionWindow({ key: 'monthly', year: 2026, month: 2 });
    const assignments = [
      assignment({ customer_id: A }),
      assignment({ customer_id: B, registration_id: '22220000-0000-0000-0000-000000000002' }),
      assignment({ customer_id: C, registration_id: '33330000-0000-0000-0000-000000000003' }),
    ];
    const result = recurringCompetitionRankings(
      assignments,
      [
        send(A, 'V0', '2026-02-10T00:00:00.000Z', 'a'),
        send(B, 'V0', '2026-02-10T00:00:00.000Z', 'b'),
      ],
      [{ customer_id: A, nickname: 'A' }, { customer_id: B, nickname: 'B' }],
      window,
      'current',
      '2025-12-31T17:00:00.000Z',
      new Date('2026-02-20T00:00:00.000Z'),
    );
    expect(result.groups.beginner.female.map(entry => entry.rank)).toEqual([1, 1]);
    expect(result.groups.beginner.female).toHaveLength(2);
  });

  it('creates all six requested group slots', () => {
    const groups = recurringCompetitionRankings(
      [],
      [],
      [],
      competitionWindow({ key: 'annual', year: 2026 }),
      'current',
      '2025-12-31T17:00:00.000Z',
      new Date('2026-04-12T00:00:00.000Z'),
    ).groups;
    expect(Object.keys(groups)).toEqual(COMPETITION_CATEGORIES);
    for (const category of COMPETITION_CATEGORIES) {
      expect(Object.keys(groups[category])).toEqual(COMPETITION_DIVISIONS);
    }
  });

  it('rejects invalid grades and overlapping category assignment intervals', () => {
    const window = competitionWindow({ key: 'monthly', year: 2026, month: 2 });
    const now = new Date('2026-02-20T00:00:00.000Z');
    expect(() => recurringCompetitionRankings(
      [assignment()],
      [send(A, 'V9', '2026-02-10T00:00:00.000Z', 'signed')],
      [],
      window,
      'current',
      '2025-12-31T17:00:00.000Z',
      now,
    )).toThrow('Unknown leaderboard send grade: V9');
    expect(() => recurringCompetitionRankings(
      [assignment(), assignment({ category: 'open' })],
      [send(A, 'V1', '2026-02-10T00:00:00.000Z', 'signed')],
      [],
      window,
      'current',
      '2025-12-31T17:00:00.000Z',
      now,
    )).toThrow(/Overlapping competition assignments/);
  });
});

describe('public competition period API', () => {
  it('keeps a public climber’s true rank when a higher-scoring leader has withdrawn consent, without exposing the private entry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T12:00:00.000Z'));
    const sends = [
      send(A, 'V0', '2026-01-15T12:00:00.000Z', 'signed'),
      send(A, 'V1', '2026-02-10T12:00:00.000Z', null),
      send(B, 'V8', '2026-01-15T12:00:00.000Z', 'signed-withdrawn-consent'),
    ];
    const sendBuilder = makeBuilder({ data: sends, error: null });
    const dataByTable: Record<string, unknown[]> = {
      recurring_competition_assignment_history: [
        assignment(),
        assignment({ customer_id: B, registration_id: '22220000-0000-0000-0000-000000000002' }),
      ],
      leaderboard_effective_sends: sends,
      leaderboard_nicknames: [
        { customer_id: A, nickname: 'Public climber' },
        { customer_id: B, nickname: 'Withdrawn name' },
      ],
      recurring_competition_publication_consents: [
        { customer_id: A, withdrawn_at: null },
        { customer_id: B, withdrawn_at: '2026-03-10T00:00:00.000Z' },
      ],
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'recurring_competition_config') {
        return makeBuilder({ data: { history_available_from: '2025-12-31T17:00:00.000Z' }, error: null });
      }
      if (table === 'leaderboard_effective_sends') {
        sendBuilder.gte = vi.fn().mockReturnValue(sendBuilder);
        sendBuilder.lt = vi.fn().mockReturnValue(sendBuilder);
        return sendBuilder;
      }
      return makeBuilder({ data: dataByTable[table] ?? [], error: null });
    });

    const response = await publicLeaderboard({
      url: new URL('http://localhost/api/public/competition-leaderboard?period=monthly&year=2026&month=1'),
    } as any);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.period.label).toBe('January 2026');
    expect(body.period.status).toBe('ended');
    expect(body.period.groups.beginner.female).toEqual([
      { rank: 2, nickname: 'Public climber', total: 10, sends: 1, signed: 1 },
    ]);
    expect(sendBuilder.gte).toHaveBeenCalledWith('logged_at', '2025-12-31T17:00:00.000Z');
    expect(sendBuilder.not).toHaveBeenCalledWith('submission_id', 'is', null);
    expect(body.correction_policy).toContain('corrections and removals');
    expect(JSON.stringify(body)).not.toContain(A);
    expect(JSON.stringify(body)).not.toContain(B);
    expect(JSON.stringify(body)).not.toContain('Withdrawn name');
    expect(JSON.stringify(body)).not.toContain('260');
    expect(JSON.stringify(body)).not.toContain('withdrawn');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('marks periods before assignment-history cutover unavailable without showing participants', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'));
    mockFrom.mockImplementation((table: string) => {
      if (table === 'recurring_competition_config') {
        return makeBuilder({ data: { history_available_from: '2026-12-20T00:00:00.000Z' }, error: null });
      }
      return makeBuilder({ data: [], error: null });
    });
    const response = await publicLeaderboard({
      url: new URL('http://localhost/api/public/competition-leaderboard?period=monthly&year=2026&month=11'),
    } as any);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.period.status).toBe('unavailable');
    expect(body.period.groups.beginner.female).toEqual([]);
    expect(mockFrom.mock.calls.map(([table]) => table)).toEqual(['recurring_competition_config']);
  });

  it('marks overlapping cutover periods partial and begins score queries at the cutoff', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'));
    const cutoff = '2026-12-20T00:00:00.000Z';
    const sendBuilder = makeBuilder({ data: [], error: null });
    sendBuilder.gte = vi.fn().mockReturnValue(sendBuilder);
    sendBuilder.lt = vi.fn().mockReturnValue(sendBuilder);
    mockFrom.mockImplementation((table: string) => {
      if (table === 'recurring_competition_config') {
        return makeBuilder({ data: { history_available_from: cutoff }, error: null });
      }
      if (table === 'leaderboard_effective_sends') return sendBuilder;
      return makeBuilder({ data: [], error: null });
    });
    const response = await publicLeaderboard({
      url: new URL('http://localhost/api/public/competition-leaderboard?period=monthly&year=2026&month=12'),
    } as any);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.period.status).toBe('partial');
    expect(body.period.groups.beginner.female).toEqual([]);
    expect(sendBuilder.gte).toHaveBeenCalledWith('logged_at', cutoff);
  });

  it('rejects future periods and reports database failures', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T12:00:00.000Z'));
    const future = await publicLeaderboard({
      url: new URL('http://localhost/api/public/competition-leaderboard?period=annual&year=2027'),
    } as any);
    expect(future.status).toBe(400);

    mockFrom.mockReturnValue(makeBuilder({ data: null, error: { message: 'database unavailable' } }));
    const failed = await publicLeaderboard({ url: new URL('http://localhost/api/public/competition-leaderboard') } as any);
    expect(failed.status).toBe(500);
  });
});

describe('staff-only full competition standings API', () => {
  it('requires staff or admin authentication before reading private standings', async () => {
    const context = {
      request: new Request('http://localhost/api/competition-leaderboard'),
      url: new URL('http://localhost/api/competition-leaderboard'),
    } as any;
    mockAuth.mockResolvedValue(null);
    expect((await staffLeaderboard(context)).status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();

    mockAuth.mockResolvedValue({ username: 'part-timer', role: 'part-timer' });
    expect((await staffLeaderboard(context)).status).toBe(403);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('returns complete winner identities and ranks only to authenticated staff', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T12:00:00.000Z'));
    mockAuth.mockResolvedValue({ username: 'staff-one', role: 'staff' });
    const rows: Record<string, unknown[]> = {
      recurring_competition_assignment_history: [
        assignment(),
        assignment({ customer_id: B, registration_id: '22220000-0000-0000-0000-000000000002' }),
      ],
      leaderboard_effective_sends: [
        send(A, 'V1', '2026-01-15T12:00:00.000Z', 'public-send'),
        send(B, 'V8', '2026-01-15T12:00:00.000Z', 'private-winning-send'),
      ],
      leaderboard_nicknames: [
        { customer_id: A, nickname: 'Visible nickname' },
        { customer_id: B, nickname: 'Hidden nickname' },
      ],
      customers: [
        { id: A, full_name: 'Public participant' },
        { id: B, full_name: 'Private winner' },
      ],
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'recurring_competition_config') {
        return makeBuilder({ data: { history_available_from: '2025-12-31T17:00:00.000Z' }, error: null });
      }
      return makeBuilder({ data: rows[table] ?? [], error: null });
    });

    const response = await staffLeaderboard({
      request: new Request('http://localhost/api/competition-leaderboard'),
      url: new URL('http://localhost/api/competition-leaderboard?period=monthly&year=2026&month=1'),
    } as any);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.period.groups.beginner.female).toEqual([
      {
        customer_id: B,
        rank: 1,
        nickname: 'Hidden nickname',
        total: 260,
        sends: 1,
        signed: 1,
        customer_name: 'Private winner',
      },
      {
        customer_id: A,
        rank: 2,
        nickname: 'Visible nickname',
        total: 20,
        sends: 1,
        signed: 1,
        customer_name: 'Public participant',
      },
    ]);
    expect(mockFrom.mock.calls.some(([table]) => table === 'recurring_competition_publication_consents')).toBe(false);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });
});

describe('competition registration and publication consent APIs', () => {
  it('requires staff auth for registration and consent writes', async () => {
    mockAuth.mockResolvedValue(null);
    expect((await getParticipants(request('GET'))).status).toBe(401);
    expect((await saveParticipant(request('POST', { customer_id: A, category: 'beginner', division: 'female' }))).status).toBe(401);
    expect((await removeParticipant(request('DELETE', { customer_id: A }))).status).toBe(401);
    expect((await recordConsent(request('POST', {} , '/api/competition-publication-consent'))).status).toBe(401);
    expect((await withdrawConsent(request('DELETE', {}, '/api/competition-publication-consent'))).status).toBe(401);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('validates competition categories and division before calling the registration RPC', async () => {
    expect((await saveParticipant(request('POST', { customer_id: A, category: 'advanced', division: 'female' }))).status).toBe(400);
    expect((await saveParticipant(request('POST', { customer_id: A, category: 'intermediate', division: 'other' }))).status).toBe(400);
    expect((await saveParticipant(request('POST', { customer_id: 'bad', category: 'open', division: 'male' }))).status).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('saves category changes and ends registrations through history-preserving RPCs', async () => {
    const input = { customer_id: A, category: 'intermediate', division: 'female' };
    expect((await saveParticipant(request('POST', input))).status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('set_recurring_competition_assignment', {
      p_customer_id: A,
      p_category: 'intermediate',
      p_division: 'female',
      p_actor: 'staff-one',
    });
    expect((await removeParticipant(request('DELETE', { customer_id: A }))).status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('end_recurring_competition_registration', {
      p_customer_id: A,
      p_actor: 'staff-one',
    });
  });

  it('requires adult or guardian safeguards and supports withdrawal', async () => {
    const path = '/api/competition-publication-consent';
    expect((await recordConsent(request('POST', {
      customer_id: A, consent_scope: 'adult_self', guardian_confirmed: false, child_assent_confirmed: false,
    }, path))).status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('grant_recurring_competition_publication_consent', {
      p_customer_id: A,
      p_consent_scope: 'adult_self',
      p_guardian_confirmed: false,
      p_child_assent_confirmed: false,
      p_actor: 'staff-one',
    });
    expect((await recordConsent(request('POST', {
      customer_id: B, consent_scope: 'guardian_for_minor', guardian_confirmed: true, child_assent_confirmed: false,
    }, path))).status).toBe(400);
    expect((await recordConsent(request('POST', {
      customer_id: B, consent_scope: 'guardian_for_minor', guardian_confirmed: true, child_assent_confirmed: true,
    }, path))).status).toBe(200);
    expect((await withdrawConsent(request('DELETE', { customer_id: A }, path))).status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('withdraw_recurring_competition_publication_consent', {
      p_customer_id: A,
      p_actor: 'staff-one',
    });
  });
});
