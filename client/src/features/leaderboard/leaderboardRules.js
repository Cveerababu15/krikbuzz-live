// Ranks come from the server; equal points share a rank (1, 2, 2, 4). A rank
// shared with a neighbouring row is shown as "=2".
export function isTied(entries, index) {
  const rank = entries[index].rank;
  return entries[index - 1]?.rank === rank || entries[index + 1]?.rank === rank;
}

export function rankText(entries, index) {
  return `${isTied(entries, index) ? '=' : ''}${entries[index].rank}`;
}

// Where the signed-in fan stands when they're not in the list. Never invents a
// rank: the API only returns the top N.
export function yourPositionText({ entries, user, myPredictions, limit }) {
  if (!user || user.role !== 'fan') return null;
  if (entries.some((entry) => entry.userId === user.id)) return null;
  const scored = (myPredictions ?? []).filter((prediction) => prediction.status !== 'pending').length;
  if (scored === 0) return 'You join the leaderboard once one of your predicted overs is scored.';
  return `You're outside the top ${limit} right now.`;
}
