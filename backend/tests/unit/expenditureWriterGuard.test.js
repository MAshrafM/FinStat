// backend/tests/unit/expenditureWriterGuard.test.js
const fs = require('fs');
const path = require('path');

/**
 * Audit v3 Phase 3a (R5-3): Exhaustive Expenditure Balance Writer Inventory Guard.
 *
 * Scans all production JS files under backend/{services,utils,routes,jobs} for
 * Expenditure document creation or balance-mutating writes and asserts:
 *  1. Every file writing Expenditure documents is on the verified allowlist.
 *  2. Every balance-mutating writer routes BankAccount updates through the single
 *     choke point `applyAccountDeltas` (except `ledgerHelpers.js`, which only
 *     propagates subsequent runningBalances for callers that invoke `applyAccountDeltas`).
 */

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const SCAN_DIRS = ['services', 'utils', 'routes', 'jobs'];

// Verified 5 balance-mutating writers (all must invoke applyAccountDeltas except ledgerHelpers propagator)
const BALANCE_MUTATING_WRITERS = new Set([
  'services/ledgerService.js',
  'services/statementImportService.js',
  'utils/cardPaymentBridge.js',
  'utils/incomeBridge.js',
  'utils/ledgerHelpers.js',
]);

// Metadata-only writers (never mutate runningBalances or create Expenditure rows)
const METADATA_ONLY_WRITERS = new Set([
  'routes/creditCards.js',
  'routes/recurringSuggestions.js',
]);

const WRITE_PATTERNS = [
  /new\s+Expenditure\s*\(/,
  /Expenditure\.(create|insertMany|bulkWrite|updateOne|updateMany|findOneAndUpdate|findByIdAndUpdate|deleteOne|deleteMany|findOneAndDelete)\s*\(/,
];

function collectJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

describe('Audit v3 R5-3: Expenditure Balance Writer Inventory Guard', () => {
  const discoveredWriters = [];

  beforeAll(() => {
    for (const relDir of SCAN_DIRS) {
      const files = collectJsFiles(path.join(BACKEND_ROOT, relDir));
      for (const filePath of files) {
        const content = fs.readFileSync(filePath, 'utf8');
        const relPath = path.relative(BACKEND_ROOT, filePath).replace(/\\/g, '/');
        if (WRITE_PATTERNS.some((rx) => rx.test(content))) {
          discoveredWriters.push({ relPath, content });
        }
      }
    }
  });

  test('every file writing Expenditure documents is on the verified W3a allowlist', () => {
    const allowed = new Set([...BALANCE_MUTATING_WRITERS, ...METADATA_ONLY_WRITERS]);
    const unapproved = discoveredWriters
      .map((w) => w.relPath)
      .filter((relPath) => !allowed.has(relPath));

    expect(unapproved).toEqual([]);
  });

  test('all 4 primary balance-mutating writers import and invoke applyAccountDeltas', () => {
    const primaryWriters = [
      'services/ledgerService.js',
      'services/statementImportService.js',
      'utils/cardPaymentBridge.js',
      'utils/incomeBridge.js',
    ];

    for (const relPath of primaryWriters) {
      const match = discoveredWriters.find((w) => w.relPath === relPath);
      expect(match).toBeDefined();
      expect(match.content).toMatch(/applyAccountDeltas/);
    }
  });

  test('metadata-only writers do not create Expenditures or mutate runningBalances', () => {
    for (const relPath of METADATA_ONLY_WRITERS) {
      const match = discoveredWriters.find((w) => w.relPath === relPath);
      if (!match) continue;
      expect(match.content).not.toMatch(/new\s+Expenditure\s*\(/);
      expect(match.content).not.toMatch(/runningBalances/);
    }
  });
});
