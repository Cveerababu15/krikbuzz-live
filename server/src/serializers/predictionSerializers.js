// Explicit allowlists, as for matches and balls: internal fields and user
// details other than the display name never reach clients.

export function toPredictionResponse(prediction, matchId) {
  return {
    id: prediction._id.toString(),
    matchId,
    cycle: prediction.cycle,
    innings: prediction.innings,
    over: prediction.over,
    bucket: prediction.bucket,
    status: prediction.status,
    points: prediction.points,
    actualRuns: prediction.actualRuns,
    actualBucket: prediction.actualBucket,
    createdAt: prediction.createdAt,
    scoredAt: prediction.scoredAt,
  };
}

export function toLeaderboardEntry(row, rank) {
  return {
    rank,
    userId: row._id.toString(),
    name: row.user.name,
    points: row.points,
    predictions: row.predictions,
    exact: row.exact,
    adjacent: row.adjacent,
  };
}
