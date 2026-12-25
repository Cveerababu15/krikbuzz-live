import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketForRuns, pointsFor, PREDICTION_BUCKETS } from '../src/services/predictionScoring.js';

test('runs map to buckets at the 5/6 and 10/11 boundaries', () => {
  assert.deepEqual(
    [0, 5, 6, 10, 11, 36].map(bucketForRuns),
    ['0-5', '0-5', '6-10', '6-10', '11+', '11+']
  );
});

test('an exact bucket scores 10, a neighbouring bucket 3, the far bucket 0', () => {
  assert.equal(pointsFor('6-10', '6-10'), 10);
  assert.equal(pointsFor('0-5', '6-10'), 3);
  assert.equal(pointsFor('11+', '6-10'), 3);
  assert.equal(pointsFor('6-10', '0-5'), 3);
  assert.equal(pointsFor('0-5', '11+'), 0);
  assert.equal(pointsFor('11+', '0-5'), 0);
});

test('every bucket scores 10 against itself', () => {
  for (const bucket of PREDICTION_BUCKETS) {
    assert.equal(pointsFor(bucket, bucket), 10);
  }
});
