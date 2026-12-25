// GET /api/matches/:id/leaderboard: aggregation of stored points, ranking,
// ties, limits and what is exposed.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDatabase, stopTestDatabase } from './helpers/testDatabase.js';
import { createApp } from '../src/app.js';
import { Match } from '../src/models/Match.js';
import { User } from '../src/models/User.js';
import { Prediction } from '../src/models/Prediction.js';
import { createMatch } from '../src/services/matchService.js';

let httpServer;
let baseUrl;
let match;

before(async () => {
  await startTestDatabase();
  await Promise.all([Match.init(), User.init(), Prediction.init()]);
  await new Promise((resolve) => {
    httpServer = createApp({ clientOrigins: [] }).listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer.close(resolve));
  await stopTestDatabase();
});

beforeEach(async () => {
  await Promise.all([Match.deleteMany({}), User.deleteMany({}), Prediction.deleteMany({})]);
  match = await createMatch({ publicId: 'board-match', teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers' });
});

async function getLeaderboard(query = '', matchId = 'board-match') {
  const response = await fetch(`${baseUrl}/api/matches/${matchId}/leaderboard${query}`);
  return { status: response.status, body: await response.json() };
}

function createFan(name) {
  return User.create({ name, email: `${name.toLowerCase()}@example.com`, passwordHash: 'not-used' });
}

// Stores settled predictions directly: one per over, with the given points.
async function givePoints(user, pointsList, { forMatch = match, status } = {}) {
  await Prediction.insertMany(
    pointsList.map((points, over) => ({
      user: user._id,
      match: forMatch._id,
      cycle: 1,
      innings: 1,
      over,
      bucket: '0-5',
      status: status ?? 'scored',
      points,
      scoredAt: new Date(),
    }))
  );
}

test('fans are ranked by total points with prediction counts', async () => {
  const asha = await createFan('Asha');
  const ravi = await createFan('Ravi');
  await givePoints(asha, [10, 3, 0]);
  await givePoints(ravi, [10, 10]);

  const { status, body } = await getLeaderboard();

  assert.equal(status, 200);
  assert.equal(body.matchId, 'board-match');
  assert.deepEqual(body.leaderboard, [
    { rank: 1, userId: ravi.id, name: 'Ravi', points: 20, predictions: 2, exact: 2, adjacent: 0 },
    { rank: 2, userId: asha.id, name: 'Asha', points: 13, predictions: 3, exact: 1, adjacent: 1 },
  ]);
});

test('equal points share a rank (1, 2, 2, 4), ordered by name within the tie', async () => {
  await givePoints(await createFan('Top'), [10, 10]); // 20
  await givePoints(await createFan('Zoya'), [10, 3]); // 13
  await givePoints(await createFan('Amir'), [3, 10]); // 13
  await givePoints(await createFan('Bela'), [3, 3, 3, 3]); // 12
  await givePoints(await createFan('Last'), [0]); // 0

  const { body } = await getLeaderboard();

  assert.deepEqual(
    body.leaderboard.map(({ rank, name, points }) => [rank, name, points]),
    [
      [1, 'Top', 20],
      [2, 'Amir', 13],
      [2, 'Zoya', 13],
      [4, 'Bela', 12],
      [5, 'Last', 0],
    ]
  );
});

test('within a tie, more exact predictions come before the name order', async () => {
  await givePoints(await createFan('Abe'), Array(10).fill(3)); // 30, no exact
  await givePoints(await createFan('Zed'), [10, 10, 10]); // 30, three exact

  const { body } = await getLeaderboard();

  assert.deepEqual(
    body.leaderboard.map(({ rank, name, points, exact }) => [rank, name, points, exact]),
    [
      [1, 'Zed', 30, 3],
      [1, 'Abe', 30, 0],
    ]
  );
});

test('only settled predictions count; pending ones and fans without predictions are not listed', async () => {
  const settled = await createFan('Settled');
  const pending = await createFan('Pending');
  await createFan('Nothing');
  await givePoints(settled, [0], { status: 'void' });
  await givePoints(pending, [0], { status: 'pending' });

  const { body } = await getLeaderboard();

  assert.deepEqual(
    body.leaderboard.map(({ name, points, predictions }) => ({ name, points, predictions })),
    [{ name: 'Settled', points: 0, predictions: 1 }]
  );
});

test('predictions for other matches are not counted', async () => {
  const other = await createMatch({ publicId: 'other-match', teamA: 'Delhi', teamB: 'Kolkata' });
  const asha = await createFan('Asha');
  await givePoints(asha, [10]);
  await givePoints(asha, [10, 10], { forMatch: other });

  const { body } = await getLeaderboard();

  assert.equal(body.leaderboard[0].points, 10);
});

test('only the display name is exposed, never the email', async () => {
  const asha = await createFan('Asha');
  await givePoints(asha, [10]);

  const { body } = await getLeaderboard();

  assert.deepEqual(Object.keys(body.leaderboard[0]).sort(), ['adjacent', 'exact', 'name', 'points', 'predictions', 'rank', 'userId']);
  assert.equal(JSON.stringify(body).includes('@example.com'), false);
});

test('limit caps the list; invalid limits give 400; an unknown match gives 404', async () => {
  for (const name of ['A1', 'A2', 'A3']) {
    await givePoints(await createFan(name), [10]);
  }

  assert.equal((await getLeaderboard('?limit=2')).body.leaderboard.length, 2);
  assert.equal((await getLeaderboard()).body.leaderboard.length, 3);
  for (const limit of ['0', '101', 'abc', '1.5', '-1']) {
    assert.equal((await getLeaderboard(`?limit=${limit}`)).status, 400, limit);
  }
  assert.equal((await getLeaderboard('?limit=1&limit=2')).status, 400);
  assert.equal((await getLeaderboard('', 'no-such-match')).status, 404);
});

test('an empty leaderboard is an empty list', async () => {
  const { status, body } = await getLeaderboard();
  assert.equal(status, 200);
  assert.deepEqual(body, { matchId: 'board-match', leaderboard: [] });
});
