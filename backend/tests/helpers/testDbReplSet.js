const fs = require('fs');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

let replSet = null;

// Auto-detect local mongod installation on Windows to avoid heavy downloads
const defaultWindowsBinary = 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';
const systemBinary = process.env.MONGOMS_SYSTEM_BINARY || (fs.existsSync(defaultWindowsBinary) ? defaultWindowsBinary : undefined);

/**
 * Builds a worker-isolated MongoDB URI when connecting to a shared CI replica set.
 * Appends `_w<JEST_WORKER_ID>` to the database name so parallel Jest workers never collide.
 */
function resolveExternalReplSetUri(rawUri) {
  const workerId = process.env.JEST_WORKER_ID || '1';
  try {
    const parsed = new URL(rawUri);
    const baseDb = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.slice(1) : 'finstat_test';
    parsed.pathname = `/${baseDb}_w${workerId}`;
    return parsed.toString();
  } catch {
    return rawUri;
  }
}

/**
 * Connect to an external replica set (`process.env.MONGO_URI`, e.g. in CI)
 * or an in-memory single-node MongoDB Replica Set instance locally.
 * Supports multi-document ACID transactions with minimal overhead.
 */
async function connect() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  // Only reuse process.env.MONGO_URI in CI (e.g., local 127.0.0.1 rs0) or when explicitly opted in;
  // never connect unit/integration tests to a remote Atlas mongodb+srv:// URI loaded from local .env.
  const useExternalReplSet =
    Boolean(process.env.MONGO_URI) &&
    (process.env.CI === 'true' || process.env.USE_EXTERNAL_MONGO === 'true') &&
    !process.env.MONGO_URI.startsWith('mongodb+srv://');

  if (useExternalReplSet) {
    const uri = resolveExternalReplSetUri(process.env.MONGO_URI);
    await mongoose.connect(uri, {
      autoIndex: true,
    });
    return uri;
  }

  const replSetOptions = {
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
    },
    instanceOpts: [
      { launchTimeout: 30000 },
    ],
  };

  if (systemBinary) {
    replSetOptions.binary = { systemBinary };
  }

  replSet = await MongoMemoryReplSet.create(replSetOptions);
  const uri = replSet.getUri();

  await mongoose.connect(uri, {
    autoIndex: true,
  });

  return uri;
}

/**
 * Clear all database collections between tests
 */
async function clearDatabase() {
  if (mongoose.connection.readyState !== 1) return;
  const collections = mongoose.connection.collections;
  for (const key in collections) {
    const collection = collections[key];
    await collection.deleteMany({});
  }
}

/**
 * Disconnect and stop the in-memory Replica Set instance
 */
async function closeDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}

module.exports = {
  connect,
  clearDatabase,
  closeDatabase,
};
