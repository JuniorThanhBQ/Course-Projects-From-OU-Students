# Architecture, Privacy & Security Plan — OU Student ID & Name Privacy Self-Check Tool

**Project Location:** `vibe-code-project/ou-student-id-leak-checker/` (sibling `vibe-code-project/hcmc-ou-a-search/` is untouched)  
**Target Hosting:** GitHub Pages exclusively (`main` branch root `/`, static HTML/CSS/JS only; zero backend, zero `.env`, zero runtime dependencies)  
**Live Route:** `https://juniorthanhbq.github.io/Course-Projects-From-OU-Students/vibe-code-project/ou-student-id-leak-checker/`

---

## Section a) Static GitHub Pages Architecture, Privacy Boundaries & Search Pipeline

### 1. Client-Side Execution & Dual Search Modes
Static GitHub Pages sites cannot execute server-side code, hold API secrets (`CWE-798`), or issue direct cross-origin `fetch()` requests to search engines that omit `Access-Control-Allow-Origin: *`. To operate safely without any backend server, the application offers two explicit modes:

1. **Zero-Proxy Manual Search Flow (`#manual-only-btn`):**
   - Validates Student ID and Name locally in browser RAM and builds direct HTTPS links (`scribd.com`, `google.com`, `search.yahoo.com`, `bing.com`, `duckduckgo.com`) with `target="_blank" rel="noopener noreferrer"`.
   - Fires **zero** gateway requests; data is transmitted only when the student clicks a specific provider link.
2. **Consent-Gated Automated Gateway Check (`#proxy-consent` + `submit`):**
   - Requires explicit pre-submission acknowledgment before sending any query.
   - Runs concurrent discovery across **Track 1** (regional Scribd mirrors rotated via `buildScribdTrackUrls`) and **Track 2** (Yahoo Web Search via `buildWebTrackUrls`), followed by bounded deep document inspection (up to `MAX_DEEP_VERIFY_DOCS = 4` candidate URLs).
   - Gateway failover order (`buildProxyGateways`): `https://r.jina.ai` → `https://api.codetabs.com` → `https://api.allorigins.win`.

### 2. Data-Flow Map, Provider Terms & Retention Limitations
| Component / Recipient | Data Received | Retention / Logging Reality |
|---|---|---|
| **Browser RAM (`app.js`, `modules/*.js`)** | Student ID, Name, temporary fetched payloads | Zero `cookies`, `localStorage`, `sessionStorage`, or `IndexedDB`; raw snippets discarded in RAM. |
| **GitHub Pages Host** | HTTP requests for static files (not form inputs) | Logs visitor IP addresses at the HTTP edge for security (`docs.github.com/en/pages`). |
| **`r.jina.ai` (Jina Reader)** | Target search/doc URLs (incl. ID & Name) + visitor IP | Server logs record IP, browser, OS, ISP, timestamp, and accessed URL (`jina.ai/legal`); caches cookie-free URLs for ~5 minutes (`jina.ai/reader`). |
| **`api.codetabs.com` & `api.allorigins.win`** | Target search/doc URLs (incl. ID & Name) + visitor IP | Unauthenticated public CORS relays without verifiable zero-logging SLAs; governed by their own policies. |
| **`scribd.com` & `search.yahoo.com`** | Forwarded search queries | Subject to target ToS and anti-bot/CAPTCHA enforcement (`403`/`429`/challenges). |
| **User-Clicked Manual Links** | Query parameters sent directly to clicked provider | Governed by the clicked provider's own privacy policy (`scribd.com`, `google.com`, `yahoo.com`, `bing.com`, `duckduckgo.com`). |

> **Important:** HTTPS encrypts data in transit only; it never prevents gateways or search providers from logging or caching received URLs.

### 3. Network Resilience, Recognition & Bounded Budgets
- **Separation of States (`modules/search.js` + `modules/verdict.js`):**
  - *Gateway responded:* HTTP 200 non-empty payload received.
  - *Blocked / Challenge detected (`detectBlockOrErrorResponse`):* HTTP 403/429 (including AllOrigins `status.http_code >= 400`), Cloudflare challenges, CAPTCHAs, `AbuseAlleviationError`, `SecurityCompromiseError`, or Yahoo `"Will be right back..."`.
  - *Search response recognized (`detectRecognizedSerpResponse`):* Either extracted `>= 1` valid candidate URL or matched an explicit recognized empty-SERP phrase. Unrecognized HTML shells are flagged as `unrecognized`, never clean empty.
- **Budgets & Race Protection:**
  - `PER_ATTEMPT_TIMEOUT_MS = 7000`, `WEB_TRACK_TIMEOUT_MS = 9000`, `MAX_TOTAL_SEARCH_MS = 28000` (deadline `AbortController`), `MAX_REQUESTS_PER_SEARCH = 18`, `MAX_DEEP_VERIFY_DOCS = 4`, `COOLDOWN_MS = 2500`.
  - Per-run rate-limit circuit-breaker skips gateways returning HTTP 429; monotonic `activeSearchRunId` prevents cancelled or superseded runs from writing stale DOM updates.
  - Clean empty-state panel (`shouldShowEmptyStatePanel`) is displayed **only** when `findings.length === 0` and `completeSuccess === true`.

### 4. Normalization, Proximity & Conservative Verdict Rules
- **Validation (`modules/validation.js`):**
  - `studentId`: normalizes full-width `\uFF10-\uFF19` to ASCII, trims, enforces `/^\d{10}$/`.
  - `studentName`: collapses spaces, normalizes to Unicode `NFC` **before** validating length (`2..80`), enforces `/^[\p{L}\p{M}\s'.\-]+$/u` with at least one `\p{L}`.
- **Matching & Verdict States (`modules/verdict.js`):**
  - **No shortcut flags:** `scribdIndexedHit`, `confirmedId`, and `confirmedName` do not exist; result-count headers and query echoes (`stripQueryEchoes`) are stripped before matching.
  - **Safe URL handling:** Scribd numeric document IDs (`/document/<digits>`) and query strings are stripped before text matching so platform IDs cannot trigger Student ID matches.
  - **States:**
    - `POTENTIAL_MATCH`: Both exact 10-digit ID and normalized name matched in the same source. `checkRecordProximity` distinguishes `"nearby"` (`<= 240` chars on the same line without an intervening distinct 10-digit ID) from `"separate"` (different rows/sections of the document).
    - `ID_ONLY`: Exact 10-digit ID matched without confirming the name.
    - `NAME_ONLY`: Normalized name matched without the 10-digit ID.
  - Raw document snippets are never rendered (`CWE-200`).

---

## Section b) Institutional UI/UX, Accessibility & Non-Imitation Standards

- **Non-Imitation Identity:** Header uses `"OU Student Privacy Self-Check"` with a shield mark and explicit subtitle `"Independent Student Project — Not an official HCMOU service"`, paired with a prominent top independence notice.
- **Official OU Blue Accent (`#005BAC` / `#1956B3` / `#003E78`):** Applied with WCAG AA/AAA verified contrast ratios on calm editorial paper surfaces (`#F6F8FC` / `#FFFFFF`), restrained pure-CSS top radial wash, dual-encoded verdict badges (SVG icon + color + monospace tag), `1rem` input font floor, `>= 44×44px` touch targets, focusable `#form-error-summary`, live `0/10` digit counter, localized `<title>` and `aria-label`s, and `prefers-reduced-motion: reduce`.
- **Impeccable Craft Floor:** Zero eyebrows above headings, zero card-in-card nesting, zero one-sided `border-left` accent bars, zero emojis, zero remote fonts.

---

## Section c) Security Checklist & W3C CSP3 Compliance

- **CWE-79 (XSS):** Zero `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`/`eval`; DOM constructed solely via `document.createElement` + `textContent`; `<meta http-equiv="Content-Security-Policy">` placed before `<link>`/`<script>` per W3C CSP3 §3.3 (`index.html` limits `connect-src` to the 3 gateways; `disclaimer.html` and `404.html` enforce `connect-src 'none'`).
- **CWE-1021 (Clickjacking):** Per W3C CSP3 §6.4.2, `frame-ancestors` MUST be ignored inside `<meta>` CSP, and GitHub Pages does not allow custom HTTP response headers. The `window.top !== window.self` check in `app.js` is defense-in-depth only.
- **CWE-601 / CWE-319:** Strict `https:`-only validation rejecting credentials, non-443 ports, `localhost`, and IPv4/IPv6 literals; `<meta name="referrer" content="no-referrer" />`; `fetch()` uses `credentials: "omit"`, `referrerPolicy: "no-referrer"`, `cache: "no-store"`.
- **CWE-1333:** Bounded 512 KB payload cap, linear-time regexes.

---

## Section d) GitHub Pages Deployment & Custom 404 Notes

- **Active Configuration:** Branch-based publishing from `main` root `/` (`build_type: "legacy"`, `https_enforced: true`, `custom_404: true`), preserving sibling `vibe-code-project/hcmc-ou-a-search/`.
- **Relative Assets:** All subproject pages use `./` relative paths (`./styles.css`, `./modules/*.js`, `./app.js`, `./disclaimer.html`, `./index.html`).
- **404 Pages:** Automatic 404 handling on GitHub Pages uses repository root [`/404.html`](../../../404.html). Subproject `404.html` is a direct-access fallback page only.
