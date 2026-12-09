// backend/tests/helpers/jestSetup.js
const os = require('os');

/**
 * In Jest's default CommonJS VM environment (without --experimental-vm-modules),
 * mongodb@7.9+'s resolveRuntimeAdapters() calls `await import('os')`, which throws
 * `TypeError: A dynamic import callback was invoked without --experimental-vm-modules`.
 * MongoClient squashes that error into `client: {}`, causing MongoDB handshakes to fail
 * with `ClientMetadataMissingField: Missing required sub-document 'driver'`.
 *
 * Supplying the synchronous Node `os` module as the default `runtimeAdapters.os` keeps
 * client metadata intact across all Jest suites without requiring Node experimental flags.
 */
const runtimeAdapters = require('mongodb/lib/runtime_adapters');

if (runtimeAdapters && typeof runtimeAdapters.resolveRuntimeAdapters === 'function') {
  const originalResolve = runtimeAdapters.resolveRuntimeAdapters;
  runtimeAdapters.resolveRuntimeAdapters = async (options = {}) =>
    originalResolve({
      ...options,
      runtimeAdapters: {
        os,
        ...(options && options.runtimeAdapters ? options.runtimeAdapters : {}),
      },
    });
}
