// The featured match is the first live match, else the first in the list
// (the API already orders live, then scheduled, then completed).
export function pickFeaturedMatch(matches) {
  if (!matches || matches.length === 0) return null;
  return matches.find((match) => match.status === 'live') ?? matches[0];
}

export function countByStatus(matches) {
  const counts = { live: 0, scheduled: 0, completed: 0 };
  for (const match of matches ?? []) if (counts[match.status] !== undefined) counts[match.status] += 1;
  return counts;
}

export const STATUS_GROUPS = [
  { status: 'live', title: 'Live now' },
  { status: 'scheduled', title: 'Upcoming' },
  { status: 'completed', title: 'Results' },
];
