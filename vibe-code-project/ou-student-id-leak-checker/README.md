# OU Student ID & Name Privacy Self-Check Tool (`ou-student-id-leak-checker`)

**"Are your student ID and name exposed anywhere?"** / **"Mã số sinh viên và họ tên của bạn có bị lộ ở đâu không?"**

An independent, student-built static web application for Ho Chi Minh City Open University (OU) students to check whether their own 10-digit Student ID and full name appear in public web indices or document repositories (such as Scribd, `*.ou.edu.vn`, Studocu, SlideShare, 123doc, GitHub, and public PDFs/spreadsheets).

> **Independent Project Notice:** This is an independent educational tool, **not** affiliated with, endorsed by, or operated by Ho Chi Minh City Open University (HCMOU / `ou.edu.vn`).

---

## Architecture, Privacy & Data-Flow Boundaries

### What Runs Locally in Your Browser (Zero App Storage)
- Everything in this application runs 100% client-side as static HTML, CSS, and vanilla ES2022 JavaScript (`modules/fluid-backdrop.js`, `modules/validation.js`, `modules/verdict.js`, `modules/search.js`, `app.js`).
- **Zero app storage:** The app stores nothing in `cookies`, `localStorage`, `sessionStorage`, or `IndexedDB`, and loads zero analytics, telemetry, remote fonts, or third-party scripts.
- **Third-party PII redaction (`CWE-200`):** Fetched page text is inspected in browser RAM solely to evaluate match flags and then discarded; raw document excerpts are never rendered or persisted.

### What Leaves Your Device & Retention This App Cannot Control
1. **GitHub Pages (Static Host):** Serves static files only and never receives your form inputs. Per GitHub's official documentation, GitHub Pages logs visitor IP addresses at the HTTP edge for security purposes.
2. **Automated Gateway Check (Explicit Consent Required):** Static browser pages cannot directly fetch cross-origin search HTML due to CORS. When you check the `#proxy-consent` box and run an automated check, your browser sends search URLs containing your Student ID and name over HTTPS (`credentials: "omit"`, `referrerPolicy: "no-referrer"`, `cache: "no-store"`) via public third-party gateways:
   - `https://r.jina.ai` (Jina Reader — server logs record IP/browser/URL metadata per `jina.ai/legal`, and responses for cookie-free URLs are cached for ~5 minutes per `jina.ai/reader`),
   - `https://api.codetabs.com` (public unauthenticated CORS proxy),
   - `https://api.allorigins.win` (public unauthenticated CORS proxy),
   which in turn query `scribd.com`, `search.yahoo.com`, and up to 4 candidate document URLs. **HTTPS encrypts transit only; it does not prevent gateways or downstream search providers from logging, caching, or enforcing anti-bot/ToS limits.**
3. **User-Initiated Manual Search Links (Zero Gateways):** Clicking **"Prepare Manual Search Links (Zero Gateways)"** generates direct search links locally in browser RAM with **zero proxy requests**. Nothing is transmitted until you click a link, which sends that query directly to the named provider (`scribd.com`, `google.com`, `search.yahoo.com`, `bing.com`, or `duckduckgo.com`) under that provider's own privacy policy.

---

## Conservative Match States (What They Mean & Do Not Prove)

| State | Meaning | What It Does **Not** Prove |
|---|---|---|
| **`POTENTIAL MATCH`** (`ID + Name`) | Both your exact 10-digit Student ID and normalized full name were detected in the same candidate source (explicitly distinguishing **near each other** vs. **separate sections**). | Does **not** confirm exposure or prove both tokens belong to the same student record without opening the source link directly. |
| **`ID-ONLY MATCH`** | The exact 10-digit number matched, while your name was not confirmed in the retrieved preview/text (or deep verification reached its 4-document cap). | Could be an unrelated 10-digit number (phone/order/reference) or a truncated roster; manual inspection is recommended. |
| **`NAME-ONLY MATCH`** | Only a matching normalized name was observed without your 10-digit Student ID. | Common Vietnamese names collide frequently; does not show your Student ID was exposed. |
| **Clean Empty Check** | Shown **only** when queried indices returned recognized empty search responses without blocks, CAPTCHAs, timeouts, or parse failures. | **Absence of results does not prove your data is not exposed** (unindexed files, login walls, and scanned images are missed). |
| **Blocked / Partial / Degraded** | Shown whenever any gateway/target returns HTTP 403/429, a Cloudflare/CAPTCHA challenge, an unrecognized HTML shell, or times out (`7,000 ms` per-attempt, `9,000 ms` web track, `28,000 ms` total run cap, `18` max requests, `2,500 ms` cooldown). | Never reported as a clean "no matches" check; manual verification links are provided alongside any partial findings. |

---

## Security & Static-Host Hardening

- **Strict CSP (`CWE-79`):** All HTML files place `<meta http-equiv="Content-Security-Policy" ...>` before `<link>` and `<script>` tags (per W3C CSP3 §3.3), with zero `unsafe-inline` or `unsafe-eval`. `index.html` restricts `connect-src` exclusively to `https://api.allorigins.win https://api.codetabs.com https://r.jina.ai`; `disclaimer.html` and `404.html` enforce `connect-src 'none'`.
- **Clickjacking Limitation (`CWE-1021`):** GitHub Pages does not allow custom HTTP response headers, and W3C CSP3 (§6.4.2) specifies that `frame-ancestors` is ignored inside `<meta>` CSP. Therefore, the `window.top !== window.self` check in `app.js` is client-side defense-in-depth only, not an HTTP header-level guarantee.
- **Input & URL Safety (`CWE-20`, `CWE-601`, `CWE-1333`):** Validates `^\d{10}$` (full-width digit normalization), NFC-normalizes names (`2..80` chars) and strips Vietnamese diacritics (`đ/Đ -> d`), rejects `http:`/`javascript:`/`data:`/localhost/IP-literal/non-443-port URLs, strips Scribd numeric document IDs from URL matching, and caps payloads at 512 KB.

---

## Project Structure

```text
vibe-code-project/ou-student-id-leak-checker/
├── index.html          # Main bilingual (EN/VI) self-check UI with consent gate & manual flow
├── disclaimer.html     # Bilingual Privacy Notice, Data Flow & Legal Disclaimer
├── 404.html            # Subproject static fallback page (direct route only)
├── styles.css          # Dark abyssal fluid-ink editorial stylesheet (OU Blue #005BAC / #1956B3 accent)
├── modules/
│   ├── fluid-backdrop.js # Low-lag WebGL1/2D fluid-ink backdrop (capped buffer <= 180k px, 24fps, pause/reduced-motion)
│   ├── validation.js   # Input validation, Vietnamese normalization, proximity matching
│   ├── verdict.js      # URL sanitizer, query-echo stripping, block/SERP detection, verdicts
│   └── search.js       # Bounded gateway failover, multi-track search & deep verify
├── app.js              # UI controller, bilingual DOM renderer, frame defense, CommonJS export
├── app.test.js         # Deterministic Node.js unit, regression & static security suite
├── package.json        # Package manifest (`npm test` -> `node --test app.test.js`)
├── README.md           # Project documentation
└── docs/
    ├── PLAN.md         # Architecture, privacy, security & deployment specification
    └── DECISIONS.md    # Architectural, privacy & verdict decision log
```

---

## Running Locally & Testing

1. **Run Automated Unit, Regression & Security Tests (Node.js 18+):**
   ```bash
   npm --prefix vibe-code-project/ou-student-id-leak-checker test
   ```
   - **What tests cover:** Input validation, Vietnamese NFC/NFD normalization, ReDoS bounds, HTTPS/local-host URL sanitization, `POTENTIAL_MATCH` (`nearby` vs `separate`) / `ID_ONLY` / `NAME_ONLY` verdicts, third-party PII redaction, Scribd result-count & query-echo non-contamination, Cloudflare/CAPTCHA/AllOrigins-403/unrecognized-HTML rejection, partial track failures, request caps, cancellation, `applyUiLanguage`, `renderManualVerificationLinks`, and static HTML/CSP/relative-path/root-`404.html` audits.
   - **What tests do not cover:** Tests use synthetic fixtures and mocked `fetchImpl` responses only; they do not verify live third-party gateway uptime, live search engine DOM changes, or headless-browser CI execution.

2. **Serve Static Files Locally:**
   ```bash
   npx serve .
   # Or using Python:
   python -m http.server 8080 --directory vibe-code-project/ou-student-id-leak-checker
   ```
   All internal links and assets use explicit relative paths (`./styles.css`, `./modules/*.js`, `./app.js`, `./disclaimer.html`, `./index.html`).

---

## GitHub Pages Deployment & 404 Behavior

- **Publishing Source:** Configured in repository Pages settings as branch-based publishing (`build_type: "legacy"`, branch `main`, folder `/ (root)`, HTTPS enforced). No separate Pages deploy workflow is used, preserving the repository root and sibling projects (such as `vibe-code-project/hcmc-ou-a-search/`).
- **Live Routes:**
  - Self-Check Tool: [`https://juniorthanhbq.github.io/Course-Projects-From-OU-Students/vibe-code-project/ou-student-id-leak-checker/`](https://juniorthanhbq.github.io/Course-Projects-From-OU-Students/vibe-code-project/ou-student-id-leak-checker/)
  - Privacy & Legal Disclaimer: [`https://juniorthanhbq.github.io/Course-Projects-From-OU-Students/vibe-code-project/ou-student-id-leak-checker/disclaimer.html`](https://juniorthanhbq.github.io/Course-Projects-From-OU-Students/vibe-code-project/ou-student-id-leak-checker/disclaimer.html)
- **Custom 404 Behavior:** Per GitHub Pages documentation, automatic HTTP 404 handling comes exclusively from the publishing root [`/404.html`](../../404.html). The subproject `404.html` acts only as a static page if visited directly at `/vibe-code-project/ou-student-id-leak-checker/404.html`.
