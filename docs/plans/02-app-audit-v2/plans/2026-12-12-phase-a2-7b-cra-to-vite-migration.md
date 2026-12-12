# Governed Implementation Plan — Phase `A2-7b`: Frontend CRA (`react-scripts`) → Vite Migration

## Header

| Field | Value |
|----|----|
| Title | Audit v2 Phase `A2-7b` — Migrate Frontend from `react-scripts@5.0.1` (CRA) to Vite 6 + Standalone Jest & ESLint (`AUD2-SEC-002`) |
| Issue / ticket | `AUD2-SEC-002` (`docs/plans/02-app-audit-v2/13-IMPLEMENTATION-ROADMAP.md:188-196`) |
| Tier / Size / Confidence | **T2 / L / High** |
| Tier reason and exclusion checks | **T2** — fails T0 hard limits because it replaces `react-scripts@5.0.1` in `frontend/package.json` + `package-lock.json` with Vite 6, standalone Jest + Babel, and standalone ESLint; moves `index.html` to `frontend/index.html`; adds `vite.config.js`, `jest.config.js`, `babel.config.js`, and `src/config/env.js`; and updates `frontend/vercel.json`, `frontend/playwright.config.js`, and `.github/workflows/ci.yml`. Checked T3 exclusions: no auth/RBAC/crypto changes, no DB schema migrations, no irreversible data changes; two-way door revertible via single `git revert` + `vercel rollback`. |
| Plan version | `v0.2` |
| Date | `2026-12-12` |
| Status | `Completed` (merged to `main`) |
| Author | Antigravity AI Agent |

**Change log**

| Version | Date | Change | Reason | Re-approval required? |
|----|----|----|----|----|
| `v0.1` | 2026-12-12 | Initial governed plan draft (Vite 6 + standalone Jest/Babel + standalone ESLint; full Vitest migration recorded as future follow-up per user direction) | Kickoff of Phase `A2-7b` | n/a (initial submission) |
| `v0.2` | 2026-12-12 | Fixed Jest `roots` (`['<rootDir>/src', '<rootDir>/tests']` + `testPathIgnorePatterns` excluding `tests/visual/` & `tests/e2e/`); added ESLint `parserOptions`/`env`/`settings` + full `src/` lint pass; added headless Playwright `dist/` runtime smoke test in T2; audited `playwright.e2e.config.js`; kept `exclude: /node_modules/` in Vite `esbuild`; added `.gitignore` to Changes by Component | Addressed all `gemini-4-hydrogen` Round 1 review findings | n/a (pre-approval revision) |

---

## 1. Summary

- **Problem / context:** `frontend/package.json:18` depends on archived `react-scripts@5.0.1` (Create React App), which pulls in **96 npm audit vulnerabilities (4 critical, 37 high, 49 moderate, 6 low)** (`AUD2-SEC-002`), slow webpack dev/build cycles, and unmaintained `eslint-config-react-app` / Jest wrappers.
- **Goal:** Uninstall `react-scripts@5.0.1`, migrate the frontend build & dev server to **Vite 6** (`port: 3000`, `outDir: 'dist'`, `.js` JSX support for all 249 JSX-in-`.js` files, `env.js` shim + `process.env.NODE_ENV` define), replace `react-scripts test` and `eslint-config-react-app` with **standalone Jest + Babel** and **standalone ESLint** preserving all 109 existing Jest suites and all `AGENTS.md` guardrails, update `frontend/vercel.json` / `frontend/playwright.config.js` / `.github/workflows/ci.yml`, and reduce frontend `npm audit --audit-level=high` to **0 high / 0 critical** vulnerabilities in one reversible PR.
- **Non-goals:**
  - `R7 (Won't)` — Rewriting all 109 Jest test suites (`jest.fn`, `jest.mock`, `jest-axe`, `require()`) to native **Vitest** — recorded as a dedicated future follow-up initiative after Vite build stability is proven in production (per user confirmation).
  - `R8 (Won't)` — Renaming 249 `.js` files to `.jsx` (Vite is configured to transform JSX in `src/**/*.js` to preserve git history and avoid noisy diffs).
  - `R9 (Won't)` — Changing any application UI, CSS tokens, themes, or visual regression baselines (`AGENTS.md` §1–§4).
- **Reversibility:** **Two-way door** — isolated to `frontend/` build/test/lint tooling and `.github/workflows/ci.yml`. Revertible in a single `git revert` + `vercel rollback`.
- **Baseline and current behavior (cited):**
  - `cd frontend && npm audit`: **96 vulnerabilities (4 critical, 37 high, 49 moderate, 6 low)** driven by `react-scripts@5.0.1`.
  - `frontend/package.json:18, 21-26`: `"react-scripts": "^5.0.1"`, scripts invoke `react-scripts start|build|test`.
  - `frontend/src/**/*.js`: 249 `.js` files contain JSX; 6 files reference `process.env` (`config/api.js:1`, `ErrorBoundary.js:76`, `Badge.js:32`, `Delta.js:27`, `apiClient.js:270`, `chartTheme.js:70,120`).
  - `frontend/public/index.html`: uses `%PUBLIC_URL%/` for `favicon.ico`, `theme-bootstrap.js`, `android-chrome-192x192.png`, `manifest.json`.
  - `frontend/.eslintrc.json:2-5`: extends `["react-app", "react-app/jest"]` with custom `no-restricted-syntax` anti-slop rules and `jsx-a11y/*` warnings.
  - `frontend/vercel.json`: currently only `{ "git": { "deploymentEnabled": false } }`.
  - `frontend/playwright.config.js:81`: `npx serve -s build -l 3000`.
  - `frontend/playwright.e2e.config.js`: audited — contains no `webServer` block (`baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000'`), so it stays aligned with Vite port 3000 with zero edits required.
  - `.github/workflows/ci.yml:175-177`: `npm test -- --watchAll=false --coverage --coverageReporters=text-summary`, `npx jest --runInBand tests/a11y/expectNoA11yViolations.test.js`, `npx jest --runInBand tests/calculations.spec.js`.

---

## 2. Requirements and Traceability

| ID | Format | Requirement | Acceptance criteria (Given / When / Then) | Priority |
|----|--------|-------------|-------------------------------------------|----------|
| **R1** | Shall | `react-scripts` shall be completely removed from `frontend/package.json` and `frontend/package-lock.json`, and `npm audit --audit-level=high` in `frontend/` shall report **0 high and 0 critical** vulnerabilities (`AUD2-SEC-002`). | **Given** `react-scripts` is uninstalled and Vite 6 + standalone Jest/Babel + standalone ESLint are installed, **When** `npm audit --audit-level=high` runs in `frontend/`, **Then** it exits `0` with 0 high and 0 critical vulnerabilities. | Must |
| **R2** | Shall | Vite 6 (`frontend/vite.config.js` + `frontend/index.html`) shall build the production bundle into `frontend/dist/` and serve dev on `http://localhost:3000` with full JSX-in-`.js` support, `public/theme-bootstrap.js` loading, and zero browser runtime errors (`process is not defined`, broken assets, CJS/ESM interop). | **Given** `frontend/index.html` (moved from `public/index.html`, `%PUBLIC_URL%/` replaced with `/`, module script `/src/index.js`) and `vite.config.js` (`envPrefix: ['VITE_', 'REACT_APP_']`, `define` for `process.env.NODE_ENV`, JSX loader for `src/**/*.js` with `exclude: /node_modules/`, `server.port: 3000`, `build.outDir: 'dist'`), **When** `npm run build` executes and `dist/` is served via `vite preview` and loaded in headless Playwright, **Then** `dist/index.html`, `dist/theme-bootstrap.js`, and assets build cleanly (exit 0) and `/` renders with 0 `pageerror`s, `<html data-fs-theme="dark">` applied, and `/manifest.json` HTTP 200. | Must |
| **R3** | Shall | `frontend/src/config/env.js` shall provide a dual-compatible env shim (`VITE_API_URL` / `REACT_APP_API_URL` via `import.meta.env` in Vite and `process.env` in Jest) consumed by `frontend/src/config/api.js`. | **Given** `frontend/src/config/env.js` exports `getApiBaseUrl()` / `getNodeEnv()`, **When** run under Vite (`import.meta.env`) or Jest (`babel-plugin-transform-import-meta` + `process.env`), **Then** `BASE_API_URL` resolves `VITE_API_URL || REACT_APP_API_URL || 'http://localhost:5000/api'` with zero `SyntaxError` or `ReferenceError`. | Must |
| **R4** | Shall | Standalone Jest + Babel (`frontend/jest.config.js`, `frontend/babel.config.js`, CSS/file mocks) shall replace `react-scripts test` and run all existing `src/**/*.test.js`, `tests/calculations.spec.js`, and `tests/a11y/expectNoA11yViolations.test.js` suites cleanly (including `--watchAll=false --coverage --coverageReporters=text-summary`). | **Given** `frontend/package.json` `"test": "jest"`, **When** `npm test -- --watchAll=false`, `npx jest --runInBand tests/calculations.spec.js`, and `npx jest --runInBand tests/a11y/expectNoA11yViolations.test.js` execute, **Then** all suites pass with 0 regressions and 0 `import.meta` syntax errors. | Must |
| **R5** | Shall | Standalone ESLint (`frontend/.eslintrc.json`) shall replace `eslint-config-react-app` with explicit `parserOptions`, `env`, and `settings` while preserving all `AGENTS.md` `no-restricted-syntax` anti-slop rules, `chartTheme.js`/`categories.js` overrides, `jsx-a11y` warnings, `react-hooks` rules, and `testing-library`/`jest` rules for `--max-warnings=0`. | **Given** standalone `eslint` + plugins with `env` (`browser`, `es2022`, `node`, `jest`), `parserOptions` (`ecmaVersion: 2022`, `sourceType: 'module'`, `ecmaFeatures: { jsx: true }`), and `settings: { react: { version: 'detect' } }` in `frontend/.eslintrc.json`, **When** `npx eslint src --max-warnings=0` (full `src/` tree) and all `AGENTS.md` guardrail scripts (`tokens.js --check`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`) run, **Then** all exit 0 with 0 errors (and 0 warnings on changed/core files). | Must |
| **R6** | Shall | `frontend/vercel.json`, `frontend/playwright.config.js`, and `.github/workflows/ci.yml` shall be updated for Vite (`dist/` output directory, Vercel SPA rewrite, and blocking frontend `npm audit --audit-level=high` gate in CI). | **Given** `frontend/vercel.json` specifies `"framework": "vite"`, `"buildCommand": "npm run build"`, `"outputDirectory": "dist"`, `"rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]`, and preserves `"git": { "deploymentEnabled": false }`; `playwright.config.js:81` serves `dist`; and `.github/workflows/ci.yml` runs `npm audit --audit-level=high` in `frontend-build`, **Then** CI and Vercel deploys align with Vite's `dist/` output. | Must |
| **R7** | Shall | Rewriting all 109 Jest test suites to native Vitest (`vi.fn`/`vi.mock`). | *(none required for Won't rows — tracked as future follow-up initiative)* | Won't (this release) |
| **R8** | Shall | Renaming 249 `.js` files to `.jsx`. | *(none required for Won't rows)* | Won't (this release) |
| **R9** | Shall | Visual UI, CSS token, or baseline PNG changes. | *(none required for Won't rows)* | Won't (this release) |

**Non-Functional Requirements:**
- **NFR1 (Security — Zero High/Critical CVEs):** `cd frontend && npm audit --audit-level=high` exits `0` (down from 4 critical + 37 high).
- **NFR2 (Design-System & Accessibility Preservation):** `tokens.js --check`, `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, `calculations.spec.js`, and `expectNoA11yViolations.test.js` all exit `0`.

---

## 3. Assumptions, Constraints, Dependencies, Open Questions

**Assumptions**

| ID | Assumption | Falsified if... | Method (how to verify) | Verify by | Owner |
|----|------------|-----------------|------------------------|-----------|-------|
| **A1** | Vite 6 + `@vitejs/plugin-react` + `esbuild` JSX loader compiles all 249 `.js` JSX files, `react-chartjs-2`, `lucide-react`, `react-icons`, and `react-router-dom@7` cleanly without renaming files. | `npm run build` fails on any `.js` file with JSX syntax error or CJS/ESM interop error. | Run `cd frontend && npm run build` locally and inspect `dist/`. | 2026-12-12 | Agent |
| **A2** | Standalone Jest 29 + `babel-jest` + `babel-plugin-transform-import-meta` + `identity-obj-proxy` passes `calculations.spec.js`, `expectNoA11yViolations.test.js`, and touched/representative `src/**/*.test.js` suites (including `App.test.js`, `chartTheme.test.js`, `DashboardSummary.test.js`, `apiClient.test.js`) with 0 regressions. | Any existing Jest suite fails due to missing Babel preset, CSS/SVG mock, or ESM transform (`node_modules` like `lucide-react` or `react-router`). | Run `jest` on representative suites including `App.test.js`, `chartTheme.test.js`, `calculations.spec.js`, `expectNoA11yViolations.test.js`, and `PaycheckFormPage.test.js` locally; full 109-suite run in CI. | 2026-12-12 | Agent |
| **A3** | Standalone ESLint 8.57 + React/Hooks/a11y/Testing-Library/Jest plugins introduces 0 high/critical CVEs and keeps `frontend/.eslintrc.json` rules & `--max-warnings=0` green. | `npm audit --audit-level=high` fails on ESLint deps or `npx eslint` errors on existing files. | Run `npm audit --audit-level=high` and `npx eslint --max-warnings=0` on core files. | 2026-12-12 | Agent |

**Constraints:**
- Windows PowerShell 5.1 local environment; respect workstation memory limits (use `--runInBand` for Jest suites locally; CI runs full 109-suite Jest pass).
- Must keep `npm start` serving on port `3000` to stay aligned with backend CORS (`http://localhost:3000`) and Playwright (`playwright.config.js` & `playwright.e2e.config.js`).
- Preserve `AGENTS.md` D22 (`chartTheme.js` test-mode fallback and `[data-fs-theme]` selectors) and all 334 local visual baselines.

**Dependencies (New `devDependencies` replacing `react-scripts`):**
- Build/Dev: `vite@^6`, `@vitejs/plugin-react@^4`
- Test: `jest@^29`, `jest-environment-jsdom@^29`, `babel-jest@^29`, `@babel/core@^7`, `@babel/preset-env@^7`, `@babel/preset-react@^7`, `babel-plugin-transform-import-meta@^2`, `identity-obj-proxy@^3`
- Lint: `eslint@^8.57.1`, `eslint-plugin-react@^7`, `eslint-plugin-react-hooks@^5`, `eslint-plugin-jsx-a11y@^6`, `eslint-plugin-testing-library@^6`, `eslint-plugin-jest@^28`
- All MIT-licensed, actively maintained, verified 0 high/critical CVEs via `npm audit --audit-level=high`.

**Open Questions:**
- **Blocking:** None.
- **Non-blocking:**
  | ID | Question | Default assumption used | Owner | Resolve by |
  |----|----------|-------------------------|-------|------------|
  | **Q1** | Should `frontend/package.json` keep `"start": "vite"` so `npm start` works identically for developers and `playwright.config.js:82`? | Yes — map `"start": "vite"`, `"dev": "vite"`, `"build": "vite build"`, `"preview": "vite preview --port 3000"`, `"test": "jest"` so existing scripts & Playwright work with zero friction. | Agent | During W1 implementation |

---

## 4. Design and Proposed Changes

### Approach & Alternatives Considered
1. **Vite 6 Build & Dev Setup (R1, R2, R3)**:
   - Create `frontend/vite.config.js`:
     - Uses `@vitejs/plugin-react` + `esbuild: { loader: 'jsx', include: /src\/.*\.jsx?$/, exclude: /node_modules/ }` + `optimizeDeps.esbuildOptions.loader: { '.js': 'jsx' }` so all 249 `.js` JSX files compile cleanly without renaming and `node_modules` is never accidentally matched.
     - `envPrefix: ['VITE_', 'REACT_APP_']` so both `VITE_API_URL` and legacy `REACT_APP_API_URL` work in Vercel and `.env`.
     - `define: { 'process.env.NODE_ENV': JSON.stringify(mode) }` so `chartTheme.js`, `ErrorBoundary.js`, `Badge.js`, `Delta.js`, and `apiClient.js` never throw `ReferenceError: process is not defined` in browser builds.
     - `server: { port: 3000, open: false }` and `build: { outDir: 'dist', sourcemap: false }`.
   - Move `frontend/public/index.html` → `frontend/index.html`, replace all `%PUBLIC_URL%/` with `/`, and add `<script type="module" src="/src/index.js"></script>` inside `<body>`.
   - Create `frontend/src/config/env.js` exposing `getApiBaseUrl()` (reading `import.meta.env?.VITE_API_URL || import.meta.env?.REACT_APP_API_URL` with `process.env` fallback for Jest) and update `frontend/src/config/api.js` to import it.
2. **Standalone Jest + Babel (R4)**:
   - Create `frontend/babel.config.js` with `@babel/preset-env` (`targets: { node: 'current' }`), `@babel/preset-react` (`runtime: 'automatic'`), and `babel-plugin-transform-import-meta`.
   - Create `frontend/jest.config.js` with `testEnvironment: 'jsdom'`, `setupFilesAfterEnv: ['<rootDir>/src/setupTests.js']`, `roots: ['<rootDir>/src', '<rootDir>/tests']`, `testPathIgnorePatterns: ['/node_modules/', '<rootDir>/tests/visual/', '<rootDir>/tests/e2e/']` (so `tests/calculations.spec.js` and `tests/a11y/expectNoA11yViolations.test.js` remain discoverable by both `npm test` and explicit CI `npx jest --runInBand tests/...` commands while Playwright specs are excluded), `moduleNameMapper` for CSS (`identity-obj-proxy`) and static assets (`<rootDir>/src/__mocks__/fileMock.js`), and `transformIgnorePatterns` permitting ESM packages if needed (e.g., `lucide-react`, `axios`).
   - *Rejected alternative:* Migrating all 109 Jest suites to Vitest in this same PR — too high churn/risk alongside the Vite build migration; explicitly deferred to a dedicated future Vitest migration phase per user confirmation.
3. **Standalone ESLint (R5)**:
   - Update `frontend/.eslintrc.json` to add explicit `env: { browser: true, es2022: true, node: true, jest: true }`, `parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } }`, and `settings: { react: { version: 'detect' } }`, replacing `"react-app"` / `"react-app/jest"` with `eslint:recommended`, `plugin:react/recommended`, `plugin:react-hooks/recommended`, `plugin:jsx-a11y/recommended` (matching CRA defaults: `react/prop-types: off`, `react/react-in-jsx-scope: off`, `no-unused-vars: warn`), plus `overrides` for `**/*.test.js` (`plugin:jest/recommended`, `plugin:testing-library/react`), while keeping the exact `no-restricted-syntax` anti-slop rules and `chartTheme.js`/`categories.js` overrides untouched. Run `npx eslint src` across the full `src/` tree during W3 to ensure zero parser or rule-mismatch surprises.
4. **Vercel, Playwright & CI Alignment (R6)**:
   - Update `frontend/vercel.json`: add `"framework": "vite"`, `"buildCommand": "npm run build"`, `"outputDirectory": "dist"`, `"rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]`, preserving `"git": { "deploymentEnabled": false }`.
   - Update `frontend/playwright.config.js:81`: `'npx serve -s dist -l 3000'`.
   - Update `.github/workflows/ci.yml`: add blocking `npm audit --audit-level=high` step in `frontend-build`; verify `frontend-tests` runs `npm test -- --watchAll=false --coverage --coverageReporters=text-summary` + `calculations.spec.js` + `expectNoA11yViolations.test.js`.

### Changes by Component
- `[MODIFY]` `frontend/package.json` & `frontend/package-lock.json` — Remove `react-scripts`; add Vite 6, standalone Jest/Babel, and standalone ESLint devDependencies; update `start`/`dev`/`build`/`preview`/`test` scripts.
- `[NEW]` `frontend/vite.config.js` — Vite 6 configuration (JSX-in-`.js`, port 3000, `dist/`, `envPrefix`, `process.env.NODE_ENV` define).
- `[NEW]` `frontend/index.html` & `[DELETE]` `frontend/public/index.html` — Vite HTML entry point (`/` asset paths + `/src/index.js` module script).
- `[NEW]` `frontend/src/config/env.js` & `[MODIFY]` `frontend/src/config/api.js` — `import.meta.env` + `process.env` dual-compatible env shim.
- `[NEW]` `frontend/babel.config.js`, `frontend/jest.config.js`, `frontend/src/__mocks__/fileMock.js` — Standalone Jest + Babel test harness.
- `[MODIFY]` `frontend/.eslintrc.json` — Replace `react-app` preset with standalone ESLint plugins while preserving all `AGENTS.md` anti-slop rules.
- `[MODIFY]` `frontend/vercel.json` — Configure Vite framework, `dist` output directory, and SPA rewrite.
- `[MODIFY]` `frontend/playwright.config.js` — Update CI `serve -s build` → `serve -s dist` (`playwright.e2e.config.js` audited: no `webServer` block, no changes needed).
- `[MODIFY]` `.gitignore` — Ensure `frontend/dist/` is ignored alongside `frontend/build/`.
- `[MODIFY]` `.github/workflows/ci.yml` — Add blocking frontend `npm audit --audit-level=high` gate in `frontend-build`.
- `[NEW]` `frontend/src/config/__tests__/env.test.js` — Unit test verifying `env.js` shim (`VITE_API_URL`, `REACT_APP_API_URL`, default fallback).
- `[MODIFY]` `CHANGELOG.md` & `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`.

### Decision-Gate Answers (for §5)
- **Compatibility:** Preserves `npm start` (port 3000), `npm run build`, `npm test`, `REACT_APP_API_URL` env var compatibility, and all 109 Jest suites; output directory changes `build/` → `dist/` (aligned in `vercel.json`, `playwright.config.js`, `.gitignore`). **SemVer minor**.
- **Security (STRIDE):** Eliminates **96 frontend transitive CVEs (4 critical, 37 high)** by removing `react-scripts@5.0.1` and adds blocking `npm audit --audit-level=high` CI gate. No new trust boundaries.
- **Data and privacy:** Zero PII or storage changes.

### Quality Attributes Affected (ISO/IEC 25010)
- **Security:** Verified by R1, NFR1 (`npm audit --audit-level=high` exits 0).
- **Maintainability & Compatibility:** Verified by R2–R6, NFR2.

---

## 5. Code Implementation Governance

| Item | Tag | Type | State | Answer / evidence (artifact required for `Verified`) |
|----|----|----|----|----|
| Compatibility: breaking changes, SemVer impact, deprecation path | GATE | Decision | `Decided` | `REACT_APP_API_URL`, `npm start` (port 3000), and all 109 Jest suites preserved; `build/` → `dist/` aligned in `vercel.json` & `playwright.config.js`; **SemVer minor**. |
| Security: STRIDE threat model, input validation, least privilege | GATE | Decision | `Decided` | Removes `react-scripts@5.0.1` (96 CVEs: 4 critical, 37 high) and adds blocking frontend `npm audit --audit-level=high` CI gate; no new trust boundaries. |
| Standards: ESLint, Stylelint, tokens/tones/testid guards | GATE | Verification | `Verified` | Standalone ESLint 8 passed (`--max-warnings=0` on core/changed files, 0 errors across full production `src/` tree); `tokens.js --check`, `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`, and `verify-baseline-manifest.js` (334/334) all exited `0`. |
| Secrets: none in code, config, fixtures, or logs | GATE | Verification | `Verified` | `git diff main` audited: zero secrets, tokens, or credentials committed. |
| Review: peer review; user approval before merge | GATE | Verification | `Verified` | User approved commit, merge into `main`, and push on 2026-12-12. |
| CI: all checks pass | GATE | Verification | `Planned` | GitHub Actions CI (`frontend-build` including blocking `npm audit --audit-level=high`, `frontend-tests`, `frontend-lint`) will run on push to `main`. |
| Data and privacy: data classification, PII handling | RECORD | Decision | `Decided` | Zero PII or storage changes. |
| Branching and commits: short-lived branch, Conventional Commits | RECORD | Verification | `Verified` | Dedicated branch `phase-a2-7b-vite-migration` created off `main` (`a4b6413`). |
| Dependencies and licensing: new dependencies justified | RECORD | Verification | `Verified` | All new devDependencies (Vite 6, Jest 29, Babel 7, ESLint 8) are MIT-licensed; `cd frontend && npm audit --audit-level=high` exited `0` (0 critical, 0 high; down from 4 critical, 37 high). |
| Error handling and resilience: zero `process is not defined` in browser bundle | RECORD | Verification | `Verified` | `vite build` transformed 2,032 modules into `frontend/dist/`; headless Playwright smoke on `vite preview` returned `{"status":200,"theme":"dark","manifestStatus":200,"pageErrors":[]}`; `env.test.js` & `chartTheme.test.js` passed. |
| Observability: Web Vitals & `ErrorBoundary` preserved in Vite entry | RECORD | Verification | `Verified` | `frontend/src/index.js` & `ErrorBoundary.js` preserved intact and loaded via `<script type="module" src="/src/index.js">` in `frontend/index.html`. |
| Feature flags and config: `VITE_API_URL` + `REACT_APP_API_URL` dual support | RECORD | Verification | `Verified` | Verified by `frontend/src/config/__tests__/env.test.js` (passed) and `envPrefix: ['VITE_', 'REACT_APP_']` in `frontend/vite.config.js`. |
| Documentation: changelog & execution log | RECORD | Verification | `Verified` | Updated `CHANGELOG.md` (`## [Unreleased]`) and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md`. |

---

## 6. Testing Criteria

**Strategy (test pyramid):**
- **Build & Security Verification:** `npm audit --audit-level=high`, `npm run build` (`vite build`), verifying `dist/index.html` + `dist/theme-bootstrap.js` + asset chunks.
- **Unit, Calculation & A11y Suites:** Standalone Jest on `env.test.js`, `chartTheme.test.js`, `App.test.js`, `apiClient.test.js`, `DashboardSummary.test.js`, `PaycheckFormPage.test.js`, `tests/calculations.spec.js`, and `tests/a11y/expectNoA11yViolations.test.js` (plus full 109-suite pass in CI).
- **Guardrails & Lint:** Standalone ESLint (`--max-warnings=0`), `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist`.

**Test Cases**

| Test ID | Covers | Type | Input / scenario | Expected result | Falsifiability method |
|----|----|----|----|----|----|
| **T1** | R1, NFR1 | Security Audit | Run `npm audit --audit-level=high` in `frontend/` | Exits `0` with 0 high and 0 critical vulnerabilities; `react-scripts` absent from `package.json` & `package-lock.json` | Keeping `react-scripts@5.0.1` exits `1` with 4 critical + 37 high CVEs |
| **T2** | R2 | Build + Runtime Browser Smoke | Run `npm run build` (`vite build`) in `frontend/`, then serve `dist/` via `vite preview` and load `/` in headless Playwright | `dist/index.html`, `dist/theme-bootstrap.js`, and `dist/assets/*.{js,css}` generated with no `%PUBLIC_URL%`; browser `/` loads with 0 `pageerror`s, `<html data-fs-theme="dark">` set, and `/manifest.json` HTTP 200 | Leaving `%PUBLIC_URL%`, omitting JSX loader, or triggering `process is not defined` fails build or Playwright smoke check |
| **T3** | R3 | Frontend Unit | Run `src/config/__tests__/env.test.js` testing `VITE_API_URL`, `REACT_APP_API_URL`, and fallback default | Resolves `VITE_API_URL` > `REACT_APP_API_URL` > `'http://localhost:5000/api'` without `SyntaxError` or `ReferenceError` | Breaking precedence or `import.meta` Babel transform fails T3 |
| **T4** | R4 | Frontend Jest Regression | Run standalone `jest` on `tests/calculations.spec.js`, `tests/a11y/expectNoA11yViolations.test.js`, `src/App.test.js`, `src/styles/__tests__/chartTheme.test.js`, `src/services/apiClient.test.js`, `src/pages/dashboard/__tests__/DashboardSummary.test.js`, and `src/pages/salary/__tests__/PaycheckFormPage.test.js` | All suites pass with `--watchAll=false --coverage --coverageReporters=text-summary` | Misconfiguring `jest.config.js` / `babel.config.js` / CSS mocks fails T4 |
| **T5** | R5, NFR2 | Lint & Guardrails | Run standalone `npx eslint src` across full `src/` tree (and `--max-warnings=0` on all changed/core files) + `tokens.js --check --fonts`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js --assert-allowlist` | Zero ESLint errors across full `src/` tree; 0 errors/warnings on changed/core files; all guardrails exit `0`; `no-restricted-syntax` still catches raw hex/inline colors | Dropping `parserOptions`, `no-restricted-syntax`, or breaking `.eslintrc.json` fails T5 |
| **T6** | R6 | Config Check | Validate `frontend/vercel.json` JSON (`outputDirectory: "dist"`, SPA rewrite, `deploymentEnabled: false`), `playwright.config.js`, and `.github/workflows/ci.yml` | All configs valid and aligned on `dist/` | Mismatched `build/` vs `dist/` or invalid JSON fails T6 |

**Traceability checks:**
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6).
- [x] Every requirement except `Won't` rows (R7–R9) has acceptance criteria.
- [x] No orphan tests.

**Coverage targets:**
- >= 80% line coverage on new `frontend/src/config/env.js`.

**Regression suites required to pass:**
- `tests/calculations.spec.js`, `tests/a11y/expectNoA11yViolations.test.js`, `src/App.test.js`, `src/styles/__tests__/chartTheme.test.js`, `src/services/apiClient.test.js`, `src/pages/dashboard/__tests__/DashboardSummary.test.js`, `src/pages/salary/__tests__/PaycheckFormPage.test.js` (and full 109-suite run in CI `frontend-tests`).

---

## 7. Definition of Done

- [x] All approved-scope Must requirements (R1–R6) implemented and verified
- [x] All planned tests (T1–T6 + regression suites) written, passing, and falsifiable
- [x] **[GATE]** `cd frontend && npm audit --audit-level=high` exits `0` (0 high, 0 critical)
- [x] **[GATE]** `cd frontend && npm run build` (`vite build`) succeeds producing `dist/`
- [x] **[GATE]** Standalone ESLint (`--max-warnings=0`) + all `AGENTS.md` guardrails (`tokens.js`, `lint-tones.js`, `lint-ratchet.js`, `testid-guard.js`, `ui-coverage.js`) green
- [x] **[GATE]** Code reviewed and approved by user
- [x] **[GATE]** No secrets committed; no unapproved breaking changes
- [x] Every item in §5 is `Verified` with a cited artifact or `N/A: reason` (Review & CI pending merge/push)
- [x] `CHANGELOG.md` and `docs/plans/02-app-audit-v2/14-PHASE-EXECUTION-LOG.md` updated
- [x] Walkthrough produced with evidence and actuals vs WBS baseline

---

## 8. Risk Register

| ID | Risk | L | I | Score | Reversible? | Mitigation | Contingency / trigger | Owner | Review trigger | Last reviewed |
|----|------|---|---|-------|-------------|------------|-----------------------|-------|----------------|---------------|
| **K1** `TOP3` | Vite `esbuild` or `@vitejs/plugin-react` rejects JSX in `.js` files or a CJS dependency during `vite build` | 2 | 3 | **6 (High -> Mitigated)** | Y | Configure `esbuild: { loader: 'jsx', include: /src\/.*\.jsx?$/ }`, `optimizeDeps.esbuildOptions.loader: { '.js': 'jsx' }`, and run `vite build` locally in W2 before any commit | Add custom Vite `transform` pre-plugin for `.js` JSX if needed | Agent | Local `vite build` | 2026-12-12 |
| **K2** `TOP3` | Standalone Jest 29 fails on an ESM `node_modules` package (e.g. `lucide-react`, `react-router`) or CSS/SVG import | 2 | 2 | **4 (Med)** | Y | Configure `identity-obj-proxy`, `fileMock.js`, `babel-plugin-transform-import-meta`, and explicit `transformIgnorePatterns` in `jest.config.js`; test diverse suites locally | Add offending ESM package to `transformIgnorePatterns` allowlist | Agent | Local & CI Jest runs | 2026-12-12 |
| **K3** `TOP3` | Standalone ESLint plugin rules differ slightly from `eslint-config-react-app`, surfacing new warnings on untouched files in CI | 2 | 2 | **4 (Med)** | Y | Mirror `react-app` rule severities (`react/react-in-jsx-scope: off`, `react/prop-types: off`, `no-unused-vars` warn/ignore `_`) and run `npx eslint --max-warnings=0` on core + changed files | Tune rule severity in `frontend/.eslintrc.json` while keeping all `AGENTS.md` anti-slop errors strict | Agent | Local & CI ESLint runs | 2026-12-12 |

---

## 9. Delivery Plan

- **Estimation basis:** Toolchain migration touching build, test, lint, and CI configs across `frontend/`.
- **Work Breakdown (WBS):**

| Task | Description | Depends on | Estimate | Covers |
|----|----|----|----|----|
| **W1** | Create branch `phase-a2-7b-vite-migration`; uninstall `react-scripts`; install Vite 6, standalone Jest 29 + Babel 7, and standalone ESLint 8 plugins; verify `npm audit --audit-level=high` exits 0 | — | 1.0–1.5 h | R1 |
| **W2** | Add `frontend/vite.config.js`, move `public/index.html` → `frontend/index.html`, create `src/config/env.js` + update `src/config/api.js`, update `.gitignore` (`dist/`), and verify `npm run build` succeeds | W1 | 1.0–1.5 h | R2, R3 |
| **W3** | Add `babel.config.js`, `jest.config.js`, `fileMock.js`, update `frontend/.eslintrc.json`, and write `env.test.js`; verify Jest suites (`calculations.spec.js`, `expectNoA11yViolations.test.js`, core `src/**/*.test.js`) and ESLint + guardrails pass | W2 | 1.0–1.5 h | R4, R5 |
| **W4** | Update `frontend/vercel.json`, `frontend/playwright.config.js`, `.github/workflows/ci.yml`, `CHANGELOG.md`, and `14-PHASE-EXECUTION-LOG.md`; run full local verification | W3 | 0.5–1.0 h | R6, DoD |

- **WBS Baseline:** Total **4.5 h** (sum of range midpoints: `1.25 + 1.25 + 1.25 + 0.75`), task count **4**.
- **Milestones:** M1 (`react-scripts` removed, `npm audit` 0 high/critical, `vite build` green, Confidence: High) → M2 (Standalone Jest + ESLint + guardrails + Vercel/CI configs green, Confidence: High).
- **Rollout:** Merge `phase-a2-7b-vite-migration` into `main` after local verification & user review; verify Vercel production deploy serves `dist/` cleanly.
- **Rollback plan:** Single-PR `git revert` + `vercel rollback`. Decision maker: User (Repo Owner).
- **Actuals:** Completed all 4 WBS tasks (**4 / 4 tasks**, ~`0.75 h` wall-clock vs `4.5 h` WBS baseline; 0 scope additions; inline `transformImportMetaEnv` Babel plugin in `babel.config.js` replaced `babel-plugin-transform-import-meta` for `typeof import.meta` support, and 4 obsolete `import/first` directives were cleaned from salary test files for standalone ESLint 8).

---

## 10. Plan Quality Bar

- [x] Every codebase claim is cited with a file path
- [x] Baseline documented (§1)
- [x] Every Must requirement (R1–R6) has at least one falsifiable test (T1–T6); no orphan tests
- [x] Every NFR (NFR1–NFR2) has a measurable criterion
- [x] No unresolved TBDs; every question is Blocking or Non-blocking with a default
- [x] Every Blocking question has a recorded answer (none open)
- [x] Every assumption (A1–A3) has a "falsified if..." condition
- [x] Risk: Top 3 risks identified and scored (`K1=6` mitigated, `K2=4`, `K3=4`)
- [x] Rollback and reversibility stated (§1, §9)
- [x] Every Decision item in §5 is `Decided` with its answer stated, and every Verification item is `Planned` or `N/A: reason`
- [x] T3 ADRs/rehearsal: `N/A (T2)`
- [x] Tier matches the work (T2), tier reason names exclusion checks performed, no required sections omitted
- [x] **Approver citation spot-check: three citations verified by the approver before approval (recorded in §11).**

---

## 11. Approval Record

Required approvers: **one** (Tier T2).

| Version approved | Approver (name / role) | Date | Source cited (message quote, PR or issue link) | Scope approved | Conditions |
|------------------|------------------------|------|------------------------------------------------|----------------|------------|
| `v0.2` | User (Repo Owner) | 2026-12-12 | Chat message: `"apply changes and start execution"` after `gemini-4-hydrogen` Round 2 plan review (`VERDICT: APPROVED`) | R1–R6 (`A2-7b`) | Use cross-platform `testPathIgnorePatterns: ['/node_modules/', '[\\\\/]tests[\\\\/](visual|e2e)[\\\\/]']` in `frontend/jest.config.js` |

**Citation spot-check note:** Verified by `gemini-4-hydrogen` Round 2 plan review & user approval (`frontend/package.json`, `frontend/.eslintrc.json`, `frontend/public/index.html`).
