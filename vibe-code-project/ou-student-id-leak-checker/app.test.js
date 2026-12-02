/**
 * Automated Verification Suite for OU Student ID & Name Privacy Self-Check Tool
 * Run via: `npm --prefix vibe-code-project/ou-student-id-leak-checker test`
 * Uses synthetic test fixtures and mocked fetch responses only.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = require("./app.js");

const PROJECT_DIR = __dirname;
const REPO_ROOT = path.resolve(PROJECT_DIR, "..", "..");

test("1. Input Validation: Student ID (`^\\d{10}$`) & Student Name rules including NFC length (CWE-20)", () => {
  assert.equal(app.validateStudentId("0000000000").valid, true);
  assert.equal(app.validateStudentId("  1234567890  ").valid, true);
  assert.equal(app.validateStudentId("  1234567890  ").value, "1234567890");
  assert.equal(app.validateStudentId("１２３４５６７８９０").valid, true);
  assert.equal(app.validateStudentId("１２３４５６７８９０").value, "1234567890");

  assert.equal(app.validateStudentId("").valid, false);
  assert.equal(app.validateStudentId("12345").valid, false);
  assert.equal(app.validateStudentId("123456789").valid, false);
  assert.equal(app.validateStudentId("12345678901").valid, false);
  assert.equal(app.validateStudentId("12345abcde").valid, false);
  assert.equal(app.validateStudentId("<script>12</script>").valid, false);

  // Bilingual error messages
  const emptyIdCheck = app.validateStudentId("");
  assert.ok(emptyIdCheck.errorEn.length > 0 && emptyIdCheck.errorVi.length > 0);

  const validNameVi = app.validateStudentName("  Nguyễn   Văn   Đức  ");
  assert.equal(validNameVi.valid, true);
  assert.equal(validNameVi.value, "Nguyễn Văn Đức");
  assert.equal(validNameVi.normalized, "nguyen van duc");

  // 80-char NFC Vietnamese name supplied in NFD must still be accepted after NFC normalization
  const eightyCharNfcName = ("Nguyễn ".repeat(11) + "An").slice(0, 80);
  const eightyCharNfdName = eightyCharNfcName.normalize("NFD");
  assert.ok(eightyCharNfdName.length > 80);
  assert.equal(app.validateStudentName(eightyCharNfdName).valid, true);

  assert.equal(app.validateStudentName("").valid, false);
  assert.equal(app.validateStudentName("A").valid, false);
  assert.equal(app.validateStudentName("A".repeat(81)).valid, false);
  assert.equal(app.validateStudentName("Nguyen Van A 123").valid, false);
  assert.equal(app.validateStudentName("<img src=x onerror=alert(1)>").valid, false);
  assert.equal(app.validateStudentName("javascript:alert(1)").valid, false);
  const emptyNameCheck = app.validateStudentName("");
  assert.ok(emptyNameCheck.errorEn.length > 0 && emptyNameCheck.errorVi.length > 0);
});

test("2. Vietnamese Diacritic & đ/Đ Normalization (`normalizeText`)", () => {
  assert.equal(app.normalizeText("Nguyễn Thị Đặng Hoàng"), "nguyen thi dang hoang");
  assert.equal(app.normalizeText("ĐỖ TRẦN BẢO NGỌC"), "do tran bao ngoc");
  assert.equal(app.normalizeText("  Lê-Văn_An   "), "le van an");
  const nfc = "Trần Đức Minh".normalize("NFC");
  const nfd = "Trần Đức Minh".normalize("NFD");
  assert.equal(app.normalizeText(nfc), "tran duc minh");
  assert.equal(app.normalizeText(nfd), "tran duc minh");
});

test("3. ReDoS Immunity & Bounding on Large / Adversarial Inputs (CWE-1333)", () => {
  const start = Date.now();
  const hugeInput = "a".repeat(50000) + "!";
  const vName = app.validateStudentName(hugeInput);
  assert.equal(vName.valid, false);

  const hugeDoc = "0123456789 ".repeat(40000) + " Nguyen Van A";
  const hasId = app.containsExactStudentId(hugeDoc, "1234567890");
  const hasName = app.containsNormalizedStudentName(hugeDoc, "Nguyễn Văn A");
  const elapsedMs = Date.now() - start;

  assert.equal(hasId, false);
  assert.equal(hasName, true);
  assert.ok(elapsedMs < 1000, "Matching must complete in linear time (<1000ms)");
});

test("4. Strict HTTPS URL Sanitizer & Local/Port Rejection (CWE-601, CWE-319)", () => {
  assert.equal(app.sanitizeHttpsUrl("javascript:alert(1)"), null);
  assert.equal(app.sanitizeHttpsUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(app.sanitizeHttpsUrl("vbscript:msgbox(1)"), null);
  assert.equal(app.sanitizeHttpsUrl("http://www.scribd.com/document/100000001/Sample"), null);
  assert.equal(app.sanitizeHttpsUrl("https://user:pass@www.scribd.com/document/100000001"), null);
  assert.equal(app.sanitizeHttpsUrl("https://127.0.0.1/admin"), null);
  assert.equal(app.sanitizeHttpsUrl("https://localhost/test"), null);
  assert.equal(app.sanitizeHttpsUrl("https://[::1]/test"), null);
  assert.equal(app.sanitizeHttpsUrl("https://example.com:8443/doc"), null);

  assert.equal(
    app.sanitizeHttpsUrl("https://vi.scribd.com/document/100000001/Test-Roster?utm_source=test#section"),
    "https://www.scribd.com/document/100000001/Test-Roster"
  );
  assert.equal(
    app.sanitizeHttpsUrl("https://es.scribd.com/doc/100000001/Test-Roster"),
    "https://www.scribd.com/document/100000001/Test-Roster"
  );
  assert.equal(app.sanitizeHttpsUrl("https://www.scribd.com/upload-document"), null);
  assert.equal(app.sanitizeHttpsUrl("https://www.scribd.com/oauth/signup"), null);
  assert.equal(app.sanitizeHttpsUrl("https://www.scribd.com/users/12345"), null);
  assert.equal(app.sanitizeHttpsUrl("https://support.scribd.com/hc/en-us"), null);

  const ddgWrapped =
    "https://duckduckgo.com/l/?uddg=" +
    encodeURIComponent("https://www.scribd.com/document/100000002/Test-File");
  assert.equal(
    app.sanitizeHttpsUrl(ddgWrapped),
    "https://www.scribd.com/document/100000002/Test-File"
  );

  const yahooWrapped =
    "https://r.search.yahoo.com/_ylt=A00/RU=" +
    encodeURIComponent("https://www.scribd.com/document/100000003/Test-Doc") +
    "/RK=2/RS=xyz";
  assert.equal(
    app.sanitizeHttpsUrl(yahooWrapped),
    "https://www.scribd.com/document/100000003/Test-Doc"
  );
});

test("5. Conservative Verdicts (`POTENTIAL_MATCH`, `ID_ONLY`, `NAME_ONLY`), Separate-Record Detection & PII Redaction (CWE-200)", () => {
  const sampleId = "1234567890";
  const sampleName = "Nguyễn Văn An";
  const thirdPartyPiiSnippet =
    "Danh sách lớp: 1234567890 - Nguyễn Văn An | 9876543210 - Lê Thị Bích (SĐT: 0909123456, Ngày sinh: 01/01/2004)";

  // Case A: Nearby ID and Name -> POTENTIAL_MATCH (cooccurrence: nearby)
  const potentialMatch = app.evaluateCandidateVerdict(
    {
      url: "https://vi.scribd.com/document/100000099/Danh-Sach-Sinh-Vien",
      title: "Danh sách sinh viên",
      snippet: thirdPartyPiiSnippet
    },
    sampleId,
    sampleName
  );
  assert.ok(potentialMatch);
  assert.equal(potentialMatch.verdict, "POTENTIAL_MATCH");
  assert.equal(potentialMatch.cooccurrence, "nearby");
  assert.equal(potentialMatch.hasId, true);
  assert.equal(potentialMatch.hasName, true);
  assert.ok(potentialMatch.reasonEn.toLowerCase().includes("potential match"));
  assert.ok(potentialMatch.reasonVi.toLowerCase().includes("có thể khớp"));

  // Third-party PII from snippet must NEVER appear in the serialized finding
  const serializedFinding = JSON.stringify(potentialMatch);
  assert.equal(serializedFinding.includes("9876543210"), false);
  assert.equal(serializedFinding.includes("0909123456"), false);
  assert.equal(serializedFinding.includes("Lê Thị Bích"), false);

  // Case B: ID and Name in separate student rows / distant sections -> POTENTIAL_MATCH (cooccurrence: separate)
  const separateRecordsDoc =
    "Row 1: 1234567890 - Trần Thị Bình\n" +
    "Row 2: 2233445566 - Phạm Minh Châu\n" +
    "Row 3: 3344556677 - Nguyễn Văn An";
  const separateVerdict = app.evaluateCandidateVerdict(
    {
      url: "https://example.edu.vn/roster.pdf",
      title: "Student Roster",
      bodyText: separateRecordsDoc
    },
    sampleId,
    sampleName
  );
  assert.ok(separateVerdict);
  assert.equal(separateVerdict.verdict, "POTENTIAL_MATCH");
  assert.equal(separateVerdict.cooccurrence, "separate");
  assert.ok(separateVerdict.reasonEn.toLowerCase().includes("separate"));
  assert.ok(separateVerdict.reasonVi.includes("khác nhau") || separateVerdict.reasonVi.includes("tách biệt"));

  // Case C: Scribd numeric document ID in URL must NOT trigger Student ID match
  const scribdUrlIdTrap = app.evaluateCandidateVerdict(
    {
      url: "https://www.scribd.com/document/1234567890/Unrelated-Course-Syllabus",
      title: "Unrelated Course Syllabus",
      snippet: "Syllabus overview without any student identifiers."
    },
    sampleId,
    sampleName
  );
  assert.equal(scribdUrlIdTrap, null);

  // Case D: Shortcut flags (scribdIndexedHit / confirmedId / confirmedName) must NOT establish a match
  const shortcutAttempt = app.evaluateCandidateVerdict(
    {
      url: "https://www.scribd.com/document/900000111/Unrelated-Doc",
      title: "Unrelated Doc",
      snippet: "No identifiers here",
      scribdIndexedHit: true,
      confirmedId: true,
      confirmedName: true
    },
    sampleId,
    sampleName
  );
  assert.equal(shortcutAttempt, null);

  // Case E: Only ID present -> ID_ONLY (not dismissed as false positive)
  const idOnlyFinding = app.evaluateCandidateVerdict(
    {
      url: "https://example.edu.vn/notice.pdf",
      title: "Order number 1234567890",
      snippet: "Reference ID 1234567890 without any matching student name"
    },
    sampleId,
    sampleName
  );
  assert.ok(idOnlyFinding);
  assert.equal(idOnlyFinding.verdict, "ID_ONLY");
  assert.equal(idOnlyFinding.hasId, true);
  assert.equal(idOnlyFinding.hasName, false);

  // Case F: Only Name present -> NAME_ONLY
  const nameOnlyFinding = app.evaluateCandidateVerdict(
    {
      url: "https://example.org/alumni-list",
      title: "Alumni Nguyen Van An profile",
      snippet: "Congratulating Nguyen Van An on graduation"
    },
    sampleId,
    sampleName
  );
  assert.ok(nameOnlyFinding);
  assert.equal(nameOnlyFinding.verdict, "NAME_ONLY");
  assert.equal(nameOnlyFinding.hasId, false);
  assert.equal(nameOnlyFinding.hasName, true);
});

test("6. End-to-End Pipeline (`runExposureSearch`) with Mocked SERP & Deep Document Verification", async () => {
  const testId = "1020304050";
  const testName = "Trần Minh Khoa";

  const mockFetch = async (requestUrl) => {
    if (requestUrl.includes("100000777")) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          "Document Title: Danh sach sinh vien. Content row: 1020304050 - Trần Minh Khoa - Khoa CNTT."
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () =>
        '<html><body><a href="https://vi.scribd.com/document/100000777/Danh-Sach-Lop">Danh sach lop</a><p>MSSV: 1020304050 ...</p></body></html>'
    };
  };

  const searchOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: mockFetch
  });

  assert.equal(searchOutcome.anyNetworkSuccess, true);
  assert.equal(searchOutcome.completeSuccess, true);
  assert.equal(searchOutcome.findings.length, 1);
  assert.equal(searchOutcome.findings[0].verdict, "POTENTIAL_MATCH");
  assert.equal(searchOutcome.findings[0].cooccurrence, "nearby");
  assert.equal(
    searchOutcome.findings[0].url,
    "https://www.scribd.com/document/100000777/Danh-Sach-Lop"
  );
});

test("7. Scribd Result-Count Phrases & Query Echoes Must Never Fabricate Matches", async () => {
  const testId = "1020304050";
  const testName = "Trần Minh Khoa";

  // 7.1: Scribd response reports "15 results for ..." with unrelated document + a name-only document.
  // Result count MUST NOT make unrelated docs match ID, and MUST NOT promote a name-only doc to POTENTIAL_MATCH.
  const resultCountOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async (requestUrl) => {
      if (requestUrl.includes("900000001")) {
        return {
          ok: true,
          status: 200,
          text: async () => "<html><body><h1>Unrelated Book</h1><p>General academic syllabus with no student identifiers.</p></body></html>"
        };
      }
      if (requestUrl.includes("900000002")) {
        return {
          ok: true,
          status: 200,
          text: async () => "<html><body><h1>Essay by Tran Minh Khoa</h1><p>Submitted by Trần Minh Khoa in 2022 without any ID.</p></body></html>"
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          "<html><head><title>15 results for &quot;1020304050&quot; &quot;Trần Minh Khoa&quot; | Scribd</title></head>" +
          "<body><h1>15 results for \"1020304050\" \"Trần Minh Khoa\"</h1>" +
          '<input type="search" name="query" value="1020304050 Trần Minh Khoa" />' +
          '<div class="results">' +
          '<article><a href="https://vi.scribd.com/document/900000001/Unrelated-Book">Unrelated Book</a>' +
          "<p>General academic syllabus with no student identifiers.</p></article>" +
          '<article><a href="https://vi.scribd.com/document/900000002/Name-Only-Essay">Essay by Tran Minh Khoa</a>' +
          "<p>Submitted by Trần Minh Khoa in 2022 without any ID.</p></article>" +
          "</div></body></html>"
      };
    }
  });

  assert.equal(resultCountOutcome.findings.length, 1);
  assert.equal(resultCountOutcome.findings[0].url, "https://www.scribd.com/document/900000002/Name-Only-Essay");
  assert.equal(resultCountOutcome.findings[0].verdict, "NAME_ONLY");
  assert.equal(resultCountOutcome.findings[0].hasId, false);

  // 7.2: Query echoes in <meta>, JSON state, and "Including results for" must be stripped
  const stripped = app.stripQueryEchoes(
    '<meta name="description" content="Search results for 1020304050 Trần Minh Khoa">' +
      '<script>window.__STATE__={"query":"1020304050 Trần Minh Khoa"};</script>' +
      "Including results for 1020304050 Trần Minh Khoa. Actual page text: Calculus.",
    { queryText: '"1020304050" "Trần Minh Khoa"' }
  );
  assert.equal(stripped.includes("1020304050"), false);
  assert.equal(stripped.includes("Calculus"), true);
});

test("8. Block Pages, Unrecognized Responses & Partial Failures Must Not Report Clean Empty Check", async () => {
  const testId = "1020304050";
  const testName = "Trần Minh Khoa";

  // 8.1: Cloudflare challenge returned with HTTP 200 -> blocked, NOT clean empty
  const cloudflareOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () =>
        "<html><head><title>Just a moment...</title></head><body>Checking your browser before accessing... cf-browser-verification</body></html>"
    })
  });
  assert.equal(cloudflareOutcome.completeSuccess, false);
  assert.equal(cloudflareOutcome.anyBlocked, true);
  assert.equal(app.shouldShowEmptyStatePanel(cloudflareOutcome.findings, cloudflareOutcome), false);

  // 8.2: AllOrigins JSON wrapper with upstream status.http_code 403 -> treated as blocked/failed
  const allOrigins403Outcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async (url) => {
      if (url.startsWith("https://api.allorigins.win/")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              contents: "<html><body>Access Denied - verify you are human</body></html>",
              status: { http_code: 403 }
            })
        };
      }
      return { ok: false, status: 503, text: async () => "Service Unavailable" };
    }
  });
  assert.equal(allOrigins403Outcome.completeSuccess, false);
  assert.equal(app.shouldShowEmptyStatePanel(allOrigins403Outcome.findings, allOrigins403Outcome), false);

  // 8.3: Unrecognized generic HTML page (HTTP 200, no candidates, no recognized empty-SERP marker)
  const unrecognizedOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () =>
        "<html><body><div id='app'>Please enable JavaScript to render this application.</div></body></html>"
    })
  });
  assert.equal(unrecognizedOutcome.completeSuccess, false);
  assert.equal(unrecognizedOutcome.anyUnrecognized, true);
  assert.equal(app.shouldShowEmptyStatePanel(unrecognizedOutcome.findings, unrecognizedOutcome), false);

  // 8.4: Recognized empty SERP across both tracks -> completeSuccess true, safe to show empty state
  const recognizedEmptyOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async (url) => ({
      ok: true,
      status: 200,
      text: async () =>
        url.includes("search.yahoo.com")
          ? "<html><body><div id='web'>We did not find results for your query. Try different keywords.</div></body></html>"
          : "<html><body><main>No results for \"1020304050\" on Scribd.</main></body></html>"
    })
  });
  assert.equal(recognizedEmptyOutcome.completeSuccess, true);
  assert.equal(recognizedEmptyOutcome.findings.length, 0);
  assert.equal(app.shouldShowEmptyStatePanel(recognizedEmptyOutcome.findings, recognizedEmptyOutcome), true);

  // 8.5: Partial failure (Scribd recognized empty, Yahoo blocked) -> completeSuccess false
  const partialFailureOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async (url) => {
      if (url.includes("search.yahoo.com")) {
        return {
          ok: true,
          status: 200,
          text: async () => "<html><body>Will be right back... Please verify you are human</body></html>"
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => "<html><body>No results for \"1020304050\" on Scribd.</body></html>"
      };
    }
  });
  assert.equal(partialFailureOutcome.anyRecognizedSearch, true);
  assert.equal(partialFailureOutcome.anyBlocked, true);
  assert.equal(partialFailureOutcome.completeSuccess, false);
  assert.equal(app.shouldShowEmptyStatePanel(partialFailureOutcome.findings, partialFailureOutcome), false);
});

test("9. Resilience: Gateway Failover, Request Budget Cap, Timeout, Cancellation, Dedupe & Name Word-Boundary Guards", async () => {
  const testId = "1020304050";
  const testName = "Trần Minh Khoa";

  // 9.1: Gateway failover (Jina 403 -> CodeTabs 200)
  let jinaCalls = 0;
  let codetabsCalls = 0;
  const failoverOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async (requestUrl) => {
      if (requestUrl.startsWith("https://r.jina.ai/")) {
        jinaCalls += 1;
        return { ok: false, status: 403, text: async () => "Forbidden" };
      }
      if (requestUrl.startsWith("https://api.codetabs.com/")) {
        codetabsCalls += 1;
        return {
          ok: true,
          status: 200,
          text: async () =>
            '<html><body><a href="https://vi.scribd.com/document/100000999/Roster-OU">Roster OU</a>' +
            "<p>1020304050 - Trần Minh Khoa</p></body></html>"
        };
      }
      return { ok: false, status: 503, text: async () => "Unavailable" };
    }
  });
  assert.ok(jinaCalls > 0);
  assert.ok(codetabsCalls > 0);
  assert.equal(failoverOutcome.findings.length, 1);
  assert.equal(failoverOutcome.findings[0].verdict, "POTENTIAL_MATCH");

  // 9.2: Request volume budget cap must bound total outbound calls
  let totalCalls = 0;
  await app.runExposureSearch(testId, testName, {
    maxRequests: 5,
    fetchImpl: async () => {
      totalCalls += 1;
      return { ok: false, status: 503, text: async () => "Unavailable" };
    }
  });
  assert.ok(totalCalls <= 5, "Outbound requests must respect maxRequests budget (" + totalCalls + ")");

  // 9.3: Immediate cancellation via AbortController rejects with AbortError and stops further calls
  const controller = new AbortController();
  let callsAfterAbort = 0;
  controller.abort();
  await assert.rejects(
    () =>
      app.runExposureSearch(testId, testName, {
        signal: controller.signal,
        fetchImpl: async () => {
          callsAfterAbort += 1;
          return { ok: true, status: 200, text: async () => "No results for test" };
        }
      }),
    (err) => err && err.name === "AbortError"
  );
  assert.equal(callsAfterAbort, 0);

  // 9.4: Word-boundary & single-letter noise guards in containsNormalizedStudentName
  assert.equal(app.containsNormalizedStudentName("ban nguyen van", "An Nguyen"), false);
  assert.equal(app.containsNormalizedStudentName("the van nguyen a company policy handbook", "Nguyễn Văn A"), false);
  assert.equal(app.containsNormalizedStudentName("nguyen and van met a friend yesterday", "Nguyễn Văn A"), false);
  assert.equal(app.containsNormalizedStudentName("Danh sach: Nguyen Van A - Khoa CNTT", "Nguyễn Văn A"), true);

  // 9.5: Spaced PDF glyph table row
  const spacedPdfRow =
    "5 3 2 3 5 1 0 5 0 1 6 3 P H Ạ M T Ấ N T H À N H 0 4/1 0/2 0 0 5 I T 2 3 0 3 1 0 8.5 9 c h í n " +
    "5 4 2 3 5 1 0 5 0 1 6 4 V Ă N T R U N G T H À N H 1 3/1 1/2 0 0 5 I T 2 3 0 3 1 0 9 9.3 c h í n.b a";
  assert.equal(app.containsExactStudentId(spacedPdfRow, "2351050164"), true);
  assert.equal(app.containsNormalizedStudentName(spacedPdfRow, "Văn Trung Thành"), true);

  // 9.6: Dedupe & non-overlapping Scribd mirrors
  assert.notEqual(
    app.getCanonicalDedupeKey("https://example.com/diem?id=1111"),
    app.getCanonicalDedupeKey("https://example.com/diem?id=2222")
  );
  const q0Mirrors = app.buildScribdTrackUrls("test", 0).map((e) => e.url);
  const q1Mirrors = app.buildScribdTrackUrls("test", 1).map((e) => e.url);
  for (const url of q0Mirrors) {
    assert.equal(q1Mirrors.includes(url), false);
  }
});

test("10. Static Security, CSP Ordering, Non-Imitation UI, Consent Gate & Nested Pages Assets Audit", () => {
  const jsFiles = [
    "app.js",
    "modules/validation.js",
    "modules/verdict.js",
    "modules/search.js",
    "modules/fluid-backdrop.js"
  ];
  const forbiddenJsTokens = ["inner" + "HTML", "outer" + "HTML", "insertAdjacent" + "HTML", "document.write", "eval("];

  for (const relPath of jsFiles) {
    const fullPath = path.join(PROJECT_DIR, relPath);
    assert.ok(fs.existsSync(fullPath), "Expected modular JS file: " + relPath);
    const rawSrc = fs.readFileSync(fullPath, "utf8");
    const codeOnly = rawSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const token of forbiddenJsTokens) {
      assert.equal(codeOnly.includes(token), false, relPath + " must not contain " + token);
    }
    assert.equal(/\blocalStorage\b/.test(codeOnly), false, relPath + " must not touch localStorage");
    assert.equal(/\bsessionStorage\b/.test(codeOnly), false, relPath + " must not touch sessionStorage");
    assert.equal(/\bdocument\.cookie\b/.test(codeOnly), false, relPath + " must not touch cookies");
  }

  const indexHtml = fs.readFileSync(path.join(PROJECT_DIR, "index.html"), "utf8");
  const disclaimerHtml = fs.readFileSync(path.join(PROJECT_DIR, "disclaimer.html"), "utf8");
  const notFoundHtml = fs.readFileSync(path.join(PROJECT_DIR, "404.html"), "utf8");
  const root404Html = fs.readFileSync(path.join(REPO_ROOT, "404.html"), "utf8");
  const stylesCss = fs.readFileSync(path.join(PROJECT_DIR, "styles.css"), "utf8");

  for (const [pageName, html] of [
    ["index.html", indexHtml],
    ["disclaimer.html", disclaimerHtml],
    ["404.html", notFoundHtml],
    ["root 404.html", root404Html]
  ]) {
    const cspIdx = html.indexOf('http-equiv="Content-Security-Policy"');
    const linkIdx = html.indexOf("<link");
    assert.ok(cspIdx !== -1, pageName + " must include CSP meta tag");
    assert.ok(linkIdx === -1 || cspIdx < linkIdx, pageName + " CSP meta must precede <link> tags per W3C CSP3");
    assert.equal(html.includes("unsafe-inline"), false, pageName + " CSP must forbid unsafe-inline");
    assert.equal(html.includes("unsafe-eval"), false, pageName + " CSP must forbid unsafe-eval");
    assert.equal(html.includes("frame-ancestors"), false, pageName + " meta CSP must not rely on ignored frame-ancestors");
  }

  // Subproject HTML pages must use relative ./ paths and include non-imitation + consent + manual links
  for (const [name, html] of [
    ["index.html", indexHtml],
    ["disclaimer.html", disclaimerHtml],
    ["404.html", notFoundHtml]
  ]) {
    assert.ok(html.includes('href="./styles.css"'), name + " must reference ./styles.css relatively");
    assert.ok(html.includes('src="./app.js"'), name + " must reference ./app.js relatively");
    assert.ok(html.includes('href="./disclaimer.html"'), name + " must link to ./disclaimer.html");
    assert.equal(
      html.includes('<span class="brand-name" data-i18n="en">Ho Chi Minh City Open University</span>'),
      false,
      name + " header must not impersonate the official university name as site brand"
    );
  }

  assert.ok(indexHtml.includes('id="proxy-consent"'), "index.html must require explicit proxy-consent checkbox");
  assert.ok(indexHtml.includes('id="manual-only-btn"'), "index.html must offer zero-proxy manual search flow");
  assert.ok(indexHtml.includes('id="form-error-summary"'), "index.html must include accessible error summary");
  assert.ok(indexHtml.includes('id="fluid-canvas"'), "index.html must include fluid backdrop canvas");
  assert.ok(indexHtml.includes('id="motion-toggle-btn"'), "index.html must include motion pause/resume button");
  assert.ok(indexHtml.includes('src="./modules/fluid-backdrop.js"'), "index.html must load local fluid backdrop script");
  assert.ok(indexHtml.includes("absence of results does not prove your data is not exposed"));
  assert.ok(disclaimerHtml.includes("absence of results does not prove your data is not exposed"));
  assert.equal(disclaimerHtml.includes("Explicit Note to Repository Owner"), false);

  // Bounded framebuffer resolution guarantees minimal GPU lag even on 4K displays
  const bounded4k = app.computeBoundedDimensions(3840, 2160);
  assert.ok(bounded4k.width * bounded4k.height <= app.MAX_BUFFER_PIXELS);
  assert.ok(bounded4k.width >= 120 && bounded4k.height >= 90);

  // Root 404.html must preserve routes to both vibe-code projects
  assert.ok(root404Html.includes("/vibe-code-project/ou-student-id-leak-checker/"));
  assert.ok(root404Html.includes("/vibe-code-project/hcmc-ou-a-search/"));

  // Official OU Blue accent preserved in styles.css
  assert.ok(stylesCss.toUpperCase().includes("#005BAC"));
  assert.ok(stylesCss.toUpperCase().includes("#1956B3"));
});

test("11. Bilingual UI Language Switching (`applyUiLanguage`), Gateway Allowlist & Timeout Resilience", async () => {
  // 11.1: Gateway builder rejects non-HTTPS, localhost, and recursive gateway targets
  assert.deepEqual(app.buildProxyGateways("http://example.com/test"), []);
  assert.deepEqual(app.buildProxyGateways("https://localhost/test"), []);
  assert.deepEqual(app.buildProxyGateways("https://r.jina.ai/https://example.com"), []);
  assert.equal(app.buildProxyGateways("https://example.edu.vn/list.pdf").length, 3);

  // 11.2: Per-attempt timeout aborts slow gateways instead of hanging indefinitely
  const slowOutcome = await app.runExposureSearch("1020304050", "Trần Minh Khoa", {
    maxRequests: 3,
    maxTotalMs: 80,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        if (init && init.signal) {
          init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        }
      })
  });
  assert.equal(slowOutcome.completeSuccess, false);
  assert.equal(app.shouldShowEmptyStatePanel(slowOutcome.findings, slowOutcome), false);

  // 11.3: applyUiLanguage switches lang, title, aria-label, hidden, and aria-pressed
  const attrs = new Map();
  const enSpan = {
    attrs: { "data-i18n": "en" },
    hidden: false,
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  const viSpan = {
    attrs: { "data-i18n": "vi" },
    hidden: true,
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  const navEl = {
    attrs: { "data-aria-en": "Primary navigation", "data-aria-vi": "Điều hướng chính", "aria-label": "Primary navigation" },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  const enBtn = {
    attrs: { "data-set-lang": "en", "aria-pressed": "true" },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  const viBtn = {
    attrs: { "data-set-lang": "vi", "aria-pressed": "false" },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  const mockDoc = {
    title: "EN Title",
    documentElement: {
      getAttribute(k) {
        if (k === "data-title-en") return "EN Title";
        if (k === "data-title-vi") return "VI Title";
        return attrs.get(k) ?? null;
      },
      setAttribute(k, v) { attrs.set(k, v); }
    },
    querySelectorAll(sel) {
      if (sel === "[data-i18n]") return [enSpan, viSpan];
      if (sel === "[data-aria-en][data-aria-vi]") return [navEl];
      if (sel === "[data-set-lang]") return [enBtn, viBtn];
      return [];
    }
  };

  app.applyUiLanguage(mockDoc, "vi");
  assert.equal(attrs.get("lang"), "vi");
  assert.equal(mockDoc.title, "VI Title");
  assert.equal(enSpan.hidden, true);
  assert.equal(viSpan.hidden, false);
  assert.equal(navEl.getAttribute("aria-label"), "Điều hướng chính");
  assert.equal(viBtn.getAttribute("aria-pressed"), "true");
  assert.equal(enBtn.getAttribute("aria-pressed"), "false");

  app.applyUiLanguage(mockDoc, "en");
  assert.equal(mockDoc.title, "EN Title");
  assert.equal(enSpan.hidden, false);
  assert.equal(viSpan.hidden, true);
  assert.equal(navEl.getAttribute("aria-label"), "Primary navigation");

  // 11.4: renderManualVerificationLinks renders all 5 allowlisted HTTPS provider links (including Scribd)
  const makeNode = (tag) => ({
    tagName: tag,
    attrs: {},
    children: [],
    hidden: false,
    className: "",
    textContent: "",
    get firstChild() { return this.children[0] || null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return this.attrs[k] ?? null; },
    appendChild(c) { this.children.push(c); },
    removeChild(c) {
      const idx = this.children.indexOf(c);
      if (idx !== -1) this.children.splice(idx, 1);
    }
  });
  const manualContainer = makeNode("div");
  app.renderManualVerificationLinks({ createElement: makeNode }, manualContainer, "1234567890", "Nguyen Van A");
  assert.equal(manualContainer.children.length, 5);
  const hrefs = manualContainer.children.map((a) => a.getAttribute("href"));
  assert.ok(hrefs.some((u) => u.startsWith("https://www.scribd.com/search?query=")));
  assert.ok(hrefs.some((u) => u.startsWith("https://www.google.com/search?q=")));
  assert.ok(hrefs.some((u) => u.startsWith("https://search.yahoo.com/search?p=")));
  assert.ok(hrefs.some((u) => u.startsWith("https://www.bing.com/search?q=")));
  assert.ok(hrefs.some((u) => u.startsWith("https://duckduckgo.com/?q=")));
  for (const anchor of manualContainer.children) {
    assert.equal(anchor.getAttribute("rel"), "noopener noreferrer");
    assert.equal(anchor.getAttribute("target"), "_blank");
  }
});

test("12. Review-Gate Regressions: ID-Only Query Echoes, Diacritic Proximity & Deep-Verify Failure Reporting", async () => {
  const testId = "1020304050";
  const testName = "Trần Minh Khoa";

  // 12.1 (P2): Bare 10-digit ID in Query 2 snippet must NOT be stripped by stripQueryEchoes
  const idOnlyDiscovery = await app.runExposureSearch(testId, testName, {
    fetchImpl: async (url) => {
      if (url.includes("list.pdf")) {
        return { ok: false, status: 403, text: async () => "Forbidden" };
      }
      if (url.includes(encodeURIComponent('"' + testId + '" "'))) {
        return { ok: true, status: 200, text: async () => "No results for query." };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<html><head><title>Results for "1020304050"</title></head><body>' +
          '<article><a href="https://ou.edu.vn/list.pdf">Student List</a><p>ID: 1020304050</p></article>' +
          "</body></html>"
      };
    }
  });
  assert.equal(idOnlyDiscovery.findings.length, 1);
  assert.equal(idOnlyDiscovery.findings[0].verdict, "ID_ONLY");

  // 12.2 (P3): Single-line roster with Vietnamese diacritics & intervening ID -> separate; preceding ID -> nearby
  const singleLineSeparate = app.evaluateCandidateVerdict(
    {
      url: "https://example.edu.vn/single-line-roster.pdf",
      title: "Roster",
      bodyText: "1020304050 - Lê Thị Bích | 9876543210 - Trần Minh Khoa"
    },
    testId,
    testName
  );
  assert.ok(singleLineSeparate);
  assert.equal(singleLineSeparate.verdict, "POTENTIAL_MATCH");
  assert.equal(singleLineSeparate.cooccurrence, "separate");

  const singleLineNearby = app.evaluateCandidateVerdict(
    {
      url: "https://example.edu.vn/single-line-roster-2.pdf",
      title: "Roster",
      bodyText: "9876543210 - Lê Thị Bích | Trần Minh Khoa - 1020304050"
    },
    testId,
    testName
  );
  assert.ok(singleLineNearby);
  assert.equal(singleLineNearby.verdict, "POTENTIAL_MATCH");
  assert.equal(singleLineNearby.cooccurrence, "nearby");

  // 12.3 (P4.2): Unconfirmed candidate whose deep verification fails must not produce completeSuccess: true
  const deepVerifyFailedOutcome = await app.runExposureSearch(testId, testName, {
    fetchImpl: async (url) => {
      if (url.includes("900000555")) {
        return { ok: false, status: 503, text: async () => "Unavailable" };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<html><body><article><a href="https://vi.scribd.com/document/900000555/Academic-Doc">Academic Doc</a>' +
          "<p>Summary omitted student details.</p></article></body></html>"
      };
    }
  });
  assert.equal(deepVerifyFailedOutcome.findings.length, 0);
  assert.equal(deepVerifyFailedOutcome.trackStats.deepVerify.failed > 0, true);
  assert.equal(deepVerifyFailedOutcome.completeSuccess, false);
  assert.equal(app.shouldShowEmptyStatePanel(deepVerifyFailedOutcome.findings, deepVerifyFailedOutcome), false);
});
