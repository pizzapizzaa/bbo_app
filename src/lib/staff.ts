/**
 * Staff who are not managed in the part-timer roster.
 *
 * Used to populate the staff sign-off dropdown on the public leaderboard and to
 * validate the submitted name server-side, so typos and junk never reach the
 * audit trail.
 *
 * `src/pages/pos/schedule.astro` keeps its own copy of this list.
 */
export const STAFF_NAMES = [
  'Huyen',
  'Duyen Ha',
  'Hong Hanh',
] as const;

/** True if `name` is on the roster (exact match after trimming). */
export function isKnownStaff(name: string): boolean {
  return (STAFF_NAMES as readonly string[]).includes(name.trim());
}

/**
 * Normalize non-part-time staff names and whitespace. Part-timer names and
 * their former names are canonicalized separately from the database roster.
 */
export function canonicalStaffName(name: string): string {
  const tidy = name.trim().replace(/\s+/g, ' ');
  const match = (STAFF_NAMES as readonly string[]).find((n) => n.toLowerCase() === tidy.toLowerCase());
  return match ?? tidy;
}

/**
 * Shift kinds stored in `schedule_entries.shift_type`.
 *
 * `assigned`  — the admin named the person up front (the original behaviour).
 * `part_time` — the admin posted a slot that needs filling. It starts with an
 *               empty `staff_name`; claiming writes the part-timer's name there,
 *               which is what makes every existing hours calculation — weekly
 *               totals, the part-timer panel, Monthly Hours — work unchanged.
 */
export const SHIFT_TYPES = ['assigned', 'part_time'] as const;
export type ShiftType = (typeof SHIFT_TYPES)[number];

/** Narrow an untrusted value to a ShiftType, defaulting to `'assigned'`. */
export function toShiftType(value: unknown): ShiftType {
  return value === 'part_time' ? 'part_time' : 'assigned';
}
