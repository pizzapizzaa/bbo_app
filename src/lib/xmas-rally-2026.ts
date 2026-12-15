import type { LeaderboardTotal } from './leaderboard-totals';

export const RALLY_START = '2026-12-15T04:00:00.000Z';
export const RALLY_CUTOFF = '2026-12-22T11:30:00.000Z';

export const RALLY_CATEGORIES = ['beginner', 'open'] as const;
export const RALLY_DIVISIONS = ['male', 'female'] as const;
export type RallyCategory = typeof RALLY_CATEGORIES[number];
export type RallyDivision = typeof RALLY_DIVISIONS[number];

export interface RallyParticipant {
  customer_id: string;
  category: RallyCategory;
  division: RallyDivision;
  customers?: { full_name: string } | null;
}

interface RallyNickname {
  customer_id: string;
  nickname: string;
}

export interface RallyEntry {
  rank: number;
  nickname: string;
  total: number;
  sends: number;
  signed: number;
}

export function rallyRankings(
  participants: RallyParticipant[],
  sends: LeaderboardTotal[],
  nicknames: RallyNickname[],
): Record<RallyCategory, Record<RallyDivision, RallyEntry[]>> {
  const rankings: Record<RallyCategory, Record<RallyDivision, RallyEntry[]>> = {
    beginner: { male: [], female: [] },
    open: { male: [], female: [] },
  };
  const names = new Map(nicknames.map(row => [row.customer_id, row.nickname]));
  const entries = new Map<string, RallyEntry>();

  for (const participant of participants) {
    const nickname = names.get(participant.customer_id)
      || participant.customers?.full_name.trim().split(/\s+/)[0]
      || 'Registered climber';
    const entry = { rank: 0, nickname, total: 0, sends: 0, signed: 0 };
    entries.set(participant.customer_id, entry);
    rankings[participant.category][participant.division].push(entry);
  }
  for (const send of sends) {
    const entry = entries.get(send.customer_id);
    if (!entry) continue;
    entry.total += send.total;
    entry.sends += send.sends;
    entry.signed += send.signed;
  }
  for (const category of RALLY_CATEGORIES) {
    for (const division of RALLY_DIVISIONS) {
      const entries = rankings[category][division];
      entries.sort((a, b) => b.total - a.total || a.nickname.localeCompare(b.nickname));
      entries.forEach((entry, i) => {
        entry.rank = i > 0 && entry.total === entries[i - 1].total ? entries[i - 1].rank : i + 1;
      });
    }
  }
  return rankings;
}
