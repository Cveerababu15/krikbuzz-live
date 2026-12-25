// Pure prediction rules: no database access.

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];
export const POINTS = { exact: 10, adjacent: 3, miss: 0 };

// runs is everything scored in the over, extras included.
export function bucketForRuns(runs) {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

// Neighbouring buckets are adjacent; "0-5" and "11+" are not.
export function pointsFor(predictedBucket, actualBucket) {
  const distance = Math.abs(PREDICTION_BUCKETS.indexOf(predictedBucket) - PREDICTION_BUCKETS.indexOf(actualBucket));
  if (distance === 0) {
    return POINTS.exact;
  }
  if (distance === 1) {
    return POINTS.adjacent;
  }
  return POINTS.miss;
}
