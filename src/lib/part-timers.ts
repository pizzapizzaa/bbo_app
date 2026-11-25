import { db } from './db';
import { fetchAllPages } from './paginate';

export interface PartTimer {
  id: string;
  name: string;
  aliases: string[];
  active: boolean;
}

export interface PartTimerRate {
  part_timer_id: string;
  effective_from: string;
  rate: number;
}

export async function fetchPartTimers(): Promise<PartTimer[]> {
  const { data, error } = await fetchAllPages((from, to) =>
    db.from('part_timer_roster').select('id, name, aliases, active').order('created_at').order('id').range(from, to));
  if (error) throw new Error(`Unable to load part-timer roster: ${error.message}`);
  return data as PartTimer[];
}

export async function fetchPartTimerRates(): Promise<PartTimerRate[]> {
  const { data, error } = await fetchAllPages((from, to) =>
    db.from('part_timer_rates').select('part_timer_id, effective_from, rate')
      .order('effective_from').order('part_timer_id').range(from, to));
  if (error) throw new Error(`Unable to load part-timer rates: ${error.message}`);
  return data as PartTimerRate[];
}

export function canonicalPartTimerName(name: string, roster: PartTimer[]): string | null {
  const key = name.trim().replace(/\s+/g, ' ').toLowerCase();
  const person = roster.find(p => [p.name, ...p.aliases].some(n => n.toLowerCase() === key));
  return person?.name ?? null;
}
