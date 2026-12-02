# Architectural & Design Decisions Log (`DECISIONS.md`)

This document records the architectural, privacy, security, and UX decisions for `vibe-code-project/ou-student-id-leak-checker/`.

---

## Decision 1: Directory Topology & Coexistence
- **Decision:** Keep all tool files isolated inside `vibe-code-project/ou-student-id-leak-checker/` using strictly relative `./` paths, split into small vanilla JS modules (`modules/validation.js`, `modules/verdict.js`, `modules/search.js`, `app.js`) with zero build tools or external runtime dependencies. Sibling `vibe-code-project/hcmc-ou-a-search/` remains untouched.
- **Rationale:** Improves testability and maintainability while preserving zero-dependency static GitHub Pages hosting and Node built-in `node --test` execution.

## Decision 2: Remove Result-Count Shortcuts & Adopt Conservative Verdict States
- **Context:** Setting `scribdIndexedHit` from a page-wide `"N results for"` phrase caused unrelated or name-only Scribd candidates to be treated as Student ID matches. Furthermore, `"GENUINE"` overstated co-occurrence when ID and name appeared in separate records of one document, while `"FALSE POSITIVE"` risked falsely reassuring a user on an ID-only hit whose preview truncated the name.
- **Decision:**
  1. Remove `scribdIndexedHit`, `confirmedId`, and `confirmedName` completely. Every match derives solely from verified candidate text (`title`, `snippet`, `bodyText`, non-ID URL slug).
  2. Replace `GENUINE` / `FALSE POSITIVE` with conservative states: `POTENTIAL_MATCH` (distinguishing `"nearby"` vs. `"separate"` sections via `checkRecordProximity`), `ID_ONLY`, and `NAME_ONLY`.
  3. Keep raw source excerpts out of UI, logs, and storage (`CWE-200`).

## Decision 3: Consent-Gated Public Gateways + Zero-Proxy Manual Search Flow
- **Context:** Public CORS/reader gateways (`r.jina.ai`, `api.codetabs.com`, `api.allorigins.win`) receive query URLs containing Student IDs/names and visitor IPs, and Jina Reader logs request metadata and caches cookie-free URLs for ~5 minutes. Static GitHub Pages cannot host a backend or hold search API secrets.
- **Decision:**
  1. Remain 100% static on GitHub Pages (removing prior recommendations for hosted Cloudflare Workers/backends that conflicted with the static constraint).
  2. Display a prominent pre-submission bilingual data-flow ledger naming every external recipient and stating clearly that HTTPS does not prevent provider logging or caching.
  3. Gate automated proxy requests behind an explicit `#proxy-consent` checkbox and provide a **zero-proxy "Prepare Manual Search Links"** button (`#manual-only-btn`) that generates direct provider links locally without contacting any CORS gateway.

## Decision 4: Block-Page / Unrecognized-Response Separation & Bounded Budgets
- **Decision:** Separate *gateway responded*, *blocked/challenge detected* (HTTP 403/429, AllOrigins `status.http_code >= 400`, Cloudflare/CAPTCHA pages), *search response recognized* (results or recognized empty-SERP markers), and *candidate evidence found*. Enforce `PER_ATTEMPT_TIMEOUT_MS = 7000`, `WEB_TRACK_TIMEOUT_MS = 9000`, `MAX_TOTAL_SEARCH_MS = 28000`, `MAX_REQUESTS_PER_SEARCH = 18`, `MAX_DEEP_VERIFY_DOCS = 4`, rate-limit circuit-breaking, and monotonic `activeSearchRunId` stale-race guards. Never promise fixed search durations and never report a blocked or unrecognized run as a clean empty result.

## Decision 5: Non-Imitating Institutional Branding, Accessibility & W3C CSP3 Honesty
- **Decision:**
  1. Replace official-looking `"Ho Chi Minh City Open University"` header text with `"OU Student Privacy Self-Check"` and explicit `"Independent Student Project — Not an official HCMOU service"` labeling, keeping `#005BAC` / `#1956B3` as a restrained institutional accent.
  2. Place `<meta http-equiv="Content-Security-Policy">` before `<link>`/`<script>` per W3C CSP3 §3.3, tighten `disclaimer.html`, subproject `404.html`, and root `/404.html` to `connect-src 'none'`, omit ignored `frame-ancestors` from `<meta>` per W3C CSP3 §6.4.2, and keep `window.top !== window.self` as defense-in-depth only.
  3. Preserve `main`-root GitHub Pages publishing (`build_type: "legacy"`) and root `/404.html` multi-project routing.
