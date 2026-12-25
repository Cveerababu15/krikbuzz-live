// Starts a single-node in-memory replica set. Transactions need a replica set,
// which a standalone mongodb-memory-server instance does not provide.
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replicaSet;

export async function startTestDatabase() {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  await mongoose.connect(replicaSet.getUri());
  return replicaSet.getUri();
}

export async function stopTestDatabase() {
  await mongoose.disconnect();
  await replicaSet.stop();
}
