import mongoose from 'mongoose';

export async function connectDatabase(mongodbUri) {
  // Fail queries immediately while disconnected instead of buffering them,
  // so a database outage returns an error rather than a hanging request.
  mongoose.set('bufferCommands', false);

  await mongoose.connect(mongodbUri, {
    serverSelectionTimeoutMS: 10000,
  });

  console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);

  mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => console.log('MongoDB reconnected'));
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}

export function isDatabaseConnected() {
  const CONNECTED = 1;
  return mongoose.connection.readyState === CONNECTED;
}
