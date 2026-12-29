# Phase `A2-1d` Implementation Plan — Backend Dependency CVEs, Multer 400/413 & `xlsx -> exceljs` Migration

- **Branch**: `phase-a2-1d-deps-multer-exceljs`
- **Audit Scope**: `AUD2-SEC-002` (Backend), `AUD2-BE-003`
- **Goal**: Eliminate all `high`/`critical` production dependency CVEs in `backend/package.json` (upgrading `mongoose`, `zod`, `axios`, `multer`, and transitive Express/auth packages, and replacing unpatched `xlsx@0.18.5` with `exceljs` in `backupExporter.js`), add proper `400`/`413` `MulterError` handling in `errorHandler.js`, and flip CI's `npm audit --omit=dev --audit-level=high` gate from report-only to blocking.

---

## User Review Required

> [!IMPORTANT]
> **Blocking CI `npm audit` Gate**:
> Once `xlsx` is replaced and `package-lock.json` is updated, `.github/workflows/ci.yml` will remove `continue-on-error: true` from `npm audit --omit=dev --audit-level=high`. Any future PR introducing a high/critical production CVE in `backend/` will fail CI.

> [!NOTE]
> **Baseline & Repo-Wide Audit Findings**:
> - `backend/package.json` currently pins `"zod": "^4.4.3"`, `"mongoose": "^8.16.5"`, `"axios": "^1.11.0"`, `"multer": "1.4.5-lts.1"`, and `"xlsx": "0.18.5"`. Upgrading `zod` to `^4.6.6` is a minor bump within `4.x` (no `3.x -> 4.x` breaking changes).
> - Repo-wide grep across `backend/` (`routes/`, `services/`, `utils/`, `tests/`, `scripts/`, `migrations/`) confirmed **zero** `xlsx` imports outside `backend/utils/backupExporter.js` and untracked/gitignored `backend/_seeders/`.
> - `backend/routes/backup.js` uses `multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } })` with no custom `fileFilter`.

---

## Proposed Changes

### Component 1: `xlsx -> exceljs` Migration (`AUD2-SEC-002`)

#### [MODIFY] `backend/utils/backupExporter.js`
- Replace `const XLSX = require('xlsx');` with `const ExcelJS = require('exceljs');`.
- Rewrite `buildXlsxBackup(userId = null)` using `ExcelJS.Workbook`:
  ```js
  async function buildXlsxBackup(userId = null) {
    const db = mongoose.connection.db;
    await verifyBackupRowLimit(db, userId);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'FinStat';
    workbook.created = new Date();

    for (const collName of COLLECTIONS_TO_EXPORT) {
      const coll = db.collection(collName);
      const filter = {};
      if (userId && !SYSTEM_COLLECTIONS.includes(collName)) {
        filter.user = new mongoose.Types.ObjectId(userId);
      }
      const docs = await coll.find(filter).toArray();
      const sanitizedDocs = collName === 'users' ? docs.map(sanitizeBackupUserDoc) : docs;
      const cleanDocs = sanitizedDocs.map(normalizeForXlsx);

      // Excel limits worksheet names to 31 characters
      const sheet = workbook.addWorksheet(collName.slice(0, 31));
      if (cleanDocs.length > 0) {
        const headerSet = new Set();
        for (const row of cleanDocs) {
          for (const key of Object.keys(row)) {
            headerSet.add(key);
          }
        }
        sheet.columns = Array.from(headerSet).map((key) => ({ header: key, key }));
        sheet.addRows(cleanDocs);
      }
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }
  ```
- Preserves `normalizeForXlsx(doc)` parity (ISO-8601 UTC `Date` strings, stringified `ObjectId`, JSON-serialized nested objects/arrays, empty strings for `null`/`undefined`) and returns a Node `Buffer` compatible with `res.send(buffer)` and `buffer.length`.

---

### Component 2: Backend Dependency CVE Remediation (`AUD2-SEC-002`)

#### [MODIFY] `backend/package.json` & `backend/package-lock.json`
- Remove `"xlsx": "0.18.5"` and install `"exceljs"` (pinned to latest vetted release).
- Upgrade direct dependencies to patched ranges:
  - `"mongoose": "^8.25.0"` (fixes critical `sanitizeFilter` / prototype pollution CVEs)
  - `"zod": "^4.6.6"` (fixes high constrained-collection memory exhaustion CVE)
  - `"axios": "^1.19.1"` (fixes high DoS/SSRF/prototype-pollution CVEs)
  - `"multer": "^2.0.0"` (fixes `multer@1.4.5-lts.1` CVEs)
- Run `npm audit fix` (without `--force`) so transitive `body-parser`, `follow-redirects`, `jws`, `path-to-regexp`, `proxy-addr`, `ip-address`, and `qs` resolve to patched versions in `package-lock.json`.
- **Early Transitive Audit Gate**: Run `npm audit --omit=dev --audit-level=high` immediately after swapping `xlsx` for `exceljs` and updating `package-lock.json` (before touching `.github/workflows/ci.yml`) to confirm `exceljs` transitives (`jszip`, `unzipper`, `fast-csv`, `tmp`) introduce zero high/critical CVEs (exits `0`).

---

### Component 3: Multer `400` / `413` Handling (`AUD2-BE-003`)

#### [MODIFY] `backend/middleware/errorHandler.js`
- Add explicit `MulterError` and malformed-multipart handling before the fallback `500` branch:
  ```js
  // 4b. Convert Multer / Busboy Upload Errors (413 for oversized files, 400 for malformed multipart/field errors)
  else if (err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      error = new AppError('Uploaded file exceeds the maximum allowed size limit', 413);
    } else {
      error = new AppError(err.message || 'Invalid file upload request', 400);
    }
  } else if (
    typeof err.message === 'string' &&
    /^(Multipart: Boundary not found|Unexpected end of form|Unexpected end of multipart data)/i.test(err.message)
  ) {
    error = new AppError('Malformed multipart upload request', 400);
  }
  ```
- Verify `backend/routes/backup.js` (`upload.single('backup')` with `15 * 1024 * 1024` limit) passes `MulterError` cleanly to `errorHandler` under `multer@^2.0.0` + Express `5.1.0`.

---

### Component 4: Blocking CI Gate, Tests & Documentation

#### [MODIFY] `.github/workflows/ci.yml`
- Remove `continue-on-error: true` from `Backend Dependency Security Audit` (lines 109–113) so `npm audit --omit=dev --audit-level=high` is a blocking CI gate.

#### [NEW] `backend/tests/fixtures/legacy-backup-sample.xlsx` (tracked test fixture) & [MODIFY] `backend/tests/integration/backupExportImport.test.js`
- Commit a small tracked `.xlsx` fixture (`legacy-backup-sample.xlsx`) and add tests verifying:
  - `ExcelJS` parses the tracked legacy `.xlsx` fixture cleanly (sheet/cell/UTC-date parity).
  - `GET /api/admin/backup/export?format=xlsx` returns a valid multi-sheet `ExcelJS` workbook containing all 22 sheets, expected headers, UTC ISO dates, and stripped 2FA fields (`totpEnabled: false`).
  - Uploading a `>15 MB` payload to `POST /api/admin/backup/import` returns **`413`** (not `500`).
  - Uploading an unexpected multipart field name (`.attach('wrong_field', ...)`) returns **`400`** (not `500`).

#### [MODIFY] `backend/tests/unit/middleware/errorHandler.test.js`
- Add unit tests verifying `MulterError` with `LIMIT_FILE_SIZE` maps to `413` and other `MulterError` codes (`LIMIT_UNEXPECTED_FILE`, `LIMIT_FILE_COUNT`) map to `400`.

#### [MODIFY] `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`
- Document Phase `A2-1d` changes, CVE clearance, and verification results.

---

## Verification Plan

### Automated Tests
1. **Production Security Audit Gate**:
   ```powershell
   Set-Location d:\Projects\FinStat\backend
   npm audit --omit=dev --audit-level=high
   ```
   *(Must exit `0`.)*
2. **Backend ESLint 9 (`--max-warnings=0`)**:
   ```powershell
   Set-Location d:\Projects\FinStat\backend
   npx eslint --max-warnings=0 utils/backupExporter.js middleware/errorHandler.js tests/integration/backupExportImport.test.js tests/unit/middleware/errorHandler.test.js
   ```
3. **Full Backend Jest Suite (`--runInBand --detectOpenHandles`)**:
   ```powershell
   Set-Location d:\Projects\FinStat\backend
   $env:NODE_ENV="test"
   npx jest --runInBand --detectOpenHandles
   ```
   *(Verifies all `axios` callers, `zod` schemas, `mongoose` 8.x queries, `multer` 2.x upload routes, and `exceljs` backup parity across the entire backend.)*

### Manual Verification
- Download `/api/admin/backup/export?format=xlsx` in dev and open in Excel / LibreOffice Calc to confirm multi-sheet layout and readable UTC timestamps.
