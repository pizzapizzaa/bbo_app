export interface GridSend {
  id: string;
  customer_id: string;
  wall: string;
  grade: string;
  logged_at: string;
  removed: boolean;
}

export interface GridCell {
  wall: string;
  grade: string;
  previous: number;
  count: number;
  remove_ids: string[];
}

function timestampMicros(value: string): number {
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? '';
  return Date.parse(value) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

export function sendsByCell(sends: GridSend[], customerId: string): Map<string, GridSend[]> {
  const cells = new Map<string, GridSend[]>();
  for (const send of sends) {
    if (send.customer_id !== customerId || send.removed) continue;
    const key = `${send.wall}:${send.grade}`;
    const entries = cells.get(key) ?? [];
    entries.push(send);
    cells.set(key, entries);
  }
  for (const entries of cells.values()) {
    entries.sort((a, b) => timestampMicros(b.logged_at) - timestampMicros(a.logged_at) || b.id.localeCompare(a.id));
  }
  return cells;
}

export function gridChanges(
  cells: Map<string, GridSend[]>,
  values: { wall: string; grade: string; count: number }[],
): GridCell[] {
  return values.flatMap(({ wall, grade, count }) => {
    const previousSends = cells.get(`${wall}:${grade}`) ?? [];
    const previous = previousSends.length;
    return count === previous ? [] : [{
      wall, grade, previous, count,
      remove_ids: previousSends.slice(0, Math.max(0, previous - count)).map(send => send.id),
    }];
  });
}
