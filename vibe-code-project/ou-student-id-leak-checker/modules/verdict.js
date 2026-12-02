/**
 * URL sanitization, query-echo stripping, block/recognition detection, candidate parsing, and conservative verdict grading.
 * Pure Vanilla ES2022. Zero external runtime dependencies.
 */

(function initVerdictModule(rootScope) {
  "use strict";

  const validation =
    typeof require === "function"
      ? require("./validation.js")
      : rootScope && rootScope.OUExposureModules && rootScope.OUExposureModules.validation;

  const MAX_PAYLOAD_CHARS = validation.MAX_PAYLOAD_CHARS;
  const escapeRegExp = validation.escapeRegExp;
  const containsExactStudentId = validation.containsExactStudentId;
  const containsNormalizedStudentName = validation.containsNormalizedStudentName;
  const checkRecordProximity = validation.checkRecordProximity;

  const REGIONAL_SCRIBD_HOSTS = new Set([
    "scribd.com",
    "www.scribd.com",
    "vi.scribd.com",
    "es.scribd.com",
    "id.scribd.com",
    "pt.scribd.com",
    "fr.scribd.com",
    "de.scribd.com",
    "ru.scribd.com",
    "it.scribd.com",
    "ja.scribd.com",
    "zh.scribd.com",
    "tr.scribd.com",
    "pl.scribd.com",
    "ro.scribd.com",
    "ar.scribd.com"
  ]);

  const IGNORED_SEARCH_HOSTS = new Set([
    "search.yahoo.com",
    "r.search.yahoo.com",
    "yahoo.com",
    "www.yahoo.com",
    "help.yahoo.com",
    "policies.yahoo.com",
    "guce.yahoo.com",
    "duckduckgo.com",
    "html.duckduckgo.com",
    "lite.duckduckgo.com",
    "www.bing.com",
    "bing.com",
    "go.microsoft.com",
    "support.microsoft.com",
    "privacy.microsoft.com",
    "search.brave.com",
    "brave.com",
    "cdn.search.brave.com",
    "www.google.com",
    "google.com",
    "api.allorigins.win",
    "api.codetabs.com",
    "corsproxy.io",
    "thingproxy.freeboard.io",
    "r.jina.ai",
    "jina.ai",
    "w3.org",
    "www.w3.org",
    "schema.org",
    "support.scribd.com",
    "scribdinc.com",
    "www.scribdinc.com",
    "everand.com",
    "www.everand.com",
    "instagram.com",
    "www.instagram.com",
    "twitter.com",
    "www.twitter.com",
    "x.com",
    "www.x.com",
    "facebook.com",
    "www.facebook.com",
    "pinterest.com",
    "www.pinterest.com",
    "apps.apple.com",
    "play.google.com"
  ]);

  const TRACKING_PARAMS = new Set([
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "srsltid",
    "fbclid",
    "gclid",
    "msclkid",
    "ref",
    "guccounter"
  ]);

  const BLOCK_OR_ERROR_PATTERNS = [
    /AbuseAlleviationError/i,
    /SecurityCompromiseError/i,
    /Target URL returned error/i,
    /Rate limit exceeded/i,
    /429 Too Many Requests/i,
    /Just a moment\.\.\./i,
    /Attention Required!\s*\|\s*Cloudflare/i,
    /cf-browser-verification/i,
    /\/cdn-cgi\/challenge-platform/i,
    /Verify you are human/i,
    /Please verify you are a human/i,
    /Are you a robot/i,
    /g-recaptcha/i,
    /h-captcha/i,
    /cf-turnstile/i,
    /px-captcha/i,
    /datadome/i,
    /Access Denied/i,
    /You have been blocked/i,
    /Enable JavaScript and cookies to continue/i,
    /Will be right back\.\.\./i
  ];

  const RECOGNIZED_EMPTY_SERP_PATTERNS = [
    /No results for /i,
    /Không có kết quả cho /i,
    /No se encontraron resultados para /i,
    /Tidak ada hasil untuk /i,
    /Nenhum resultado para /i,
    /\b0 results? for\b/i,
    /\b0 kết quả cho\b/i,
    /We did not find results for/i,
    /No results found for/i,
    /Check spelling or try different keywords/i,
    /did not match any documents/i
  ];

  /**
   * Unwraps search engine redirect URLs (Yahoo RU=..., DuckDuckGo uddg=...).
   */
  function unwrapSearchRedirectUrl(rawHref) {
    if (!rawHref || typeof rawHref !== "string") {
      return null;
    }
    let candidate = rawHref.trim();
    if (!candidate) {
      return null;
    }
    if (candidate.startsWith("//")) {
      candidate = "https:" + candidate;
    }

    if (candidate.includes("duckduckgo.com/l/") || candidate.includes("uddg=")) {
      const uddgMatch = candidate.match(/[?&]uddg=([^&]+)/i);
      if (uddgMatch && uddgMatch[1]) {
        try {
          candidate = decodeURIComponent(uddgMatch[1]);
        } catch {
          return null;
        }
      }
    }

    if (candidate.includes("search.yahoo.com") && candidate.includes("/RU=")) {
      const ruMatch = candidate.match(/\/RU=([^/]+)\/RK=/i);
      if (ruMatch && ruMatch[1]) {
        try {
          candidate = decodeURIComponent(ruMatch[1]);
        } catch {
          return null;
        }
      }
    }

    return candidate;
  }

  function isDisallowedLocalOrIpHost(hostLower) {
    if (!hostLower || !hostLower.includes(".")) {
      return hostLower === "localhost" || !hostLower || !hostLower.includes(".");
    }
    if (
      hostLower === "localhost" ||
      hostLower.endsWith(".localhost") ||
      hostLower.endsWith(".local") ||
      hostLower.endsWith(".internal")
    ) {
      return true;
    }
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostLower)) {
      return true;
    }
    if (hostLower.startsWith("[") || hostLower.includes(":")) {
      return true;
    }
    return false;
  }

  /**
   * Validates and canonicalizes an external URL to strict `https:` only (CWE-601, CWE-319).
   */
  function sanitizeHttpsUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") {
      return null;
    }
    const unwrapped = unwrapSearchRedirectUrl(rawUrl);
    if (!unwrapped) {
      return null;
    }

    try {
      const parsed = new URL(unwrapped);
      if (parsed.protocol !== "https:") {
        return null;
      }
      if (parsed.username || parsed.password) {
        return null;
      }
      if (parsed.port && parsed.port !== "443") {
        return null;
      }

      const hostLower = parsed.hostname.toLowerCase();
      if (isDisallowedLocalOrIpHost(hostLower)) {
        return null;
      }

      if (REGIONAL_SCRIBD_HOSTS.has(hostLower) || hostLower.endsWith(".scribd.com")) {
        if (hostLower === "support.scribd.com" || hostLower === "blog.scribd.com") {
          return null;
        }
        parsed.hostname = "www.scribd.com";
        if (parsed.pathname.startsWith("/doc/")) {
          parsed.pathname = "/document/" + parsed.pathname.slice(5);
        }
        if (!/^\/(?:document|presentation)\/\d+(?:\/|$)/i.test(parsed.pathname)) {
          return null;
        }
      }

      for (const key of Array.from(parsed.searchParams.keys())) {
        if (TRACKING_PARAMS.has(key.toLowerCase())) {
          parsed.searchParams.delete(key);
        }
      }
      parsed.hash = "";

      return parsed.href;
    } catch {
      return null;
    }
  }

  /**
   * Checks if a sanitized URL belongs to a search engine, proxy, static asset CDN, or bare domain homepage.
   */
  function isIgnoredSearchEngineUrl(httpsUrl) {
    try {
      const parsed = new URL(httpsUrl);
      const host = parsed.hostname.toLowerCase();
      const pathLower = parsed.pathname.toLowerCase();

      if (IGNORED_SEARCH_HOSTS.has(host)) {
        return true;
      }
      if (
        host.endsWith(".yahoo.com") ||
        host.endsWith(".duckduckgo.com") ||
        host.endsWith(".bing.com") ||
        host.endsWith(".brave.com") ||
        host.endsWith(".google.com") ||
        host === "scribdassets.com" ||
        host.endsWith(".scribdassets.com") ||
        host === "scribdinc.com" ||
        host.endsWith(".scribdinc.com") ||
        host === "yahoo.uservoice.com" ||
        host.endsWith(".uservoice.com")
      ) {
        return true;
      }

      if (parsed.pathname === "/" || parsed.pathname === "") {
        return true;
      }

      if (/\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js)$/i.test(pathLower)) {
        return true;
      }

      return false;
    } catch {
      return true;
    }
  }

  /**
   * Classifies a source URL into a clean, human-readable Source Name & Type.
   */
  function classifySource(httpsUrl) {
    try {
      const parsed = new URL(httpsUrl);
      const host = parsed.hostname.toLowerCase();
      const pathLower = parsed.pathname.toLowerCase();
      const matchesDomain = (h, d) => h === d || h.endsWith("." + d);

      if (matchesDomain(host, "scribd.com")) {
        return "Scribd Document Repository (scribd.com)";
      }
      if (matchesDomain(host, "ou.edu.vn")) {
        return "HCMC Open University Portal (" + host + ")";
      }
      if (matchesDomain(host, "studocu.com")) {
        return "Studocu Document Repository (studocu.com)";
      }
      if (matchesDomain(host, "slideshare.net")) {
        return "SlideShare Presentation (slideshare.net)";
      }
      if (matchesDomain(host, "123docz.net")) {
        return "123doc Document Repository (123docz.net)";
      }
      if (matchesDomain(host, "github.com") || matchesDomain(host, "githubusercontent.com")) {
        return "GitHub Public Repository (" + host + ")";
      }
      if (pathLower.endsWith(".pdf")) {
        return "Public PDF Document (" + host + ")";
      }
      if (pathLower.endsWith(".xlsx") || pathLower.endsWith(".xls") || pathLower.endsWith(".csv")) {
        return "Public Spreadsheet (" + host + ")";
      }
      return "Public Web Source (" + host + ")";
    } catch {
      return "Public Web Source";
    }
  }

  /**
   * Canonical key for deduplicating URLs (especially Scribd documents with or without trailing slugs).
   */
  function getCanonicalDedupeKey(httpsUrl) {
    try {
      const parsed = new URL(httpsUrl);
      const scribdMatch = parsed.pathname.match(/^\/(?:document|doc|presentation)\/(\d+)/i);
      if (parsed.hostname === "www.scribd.com" && scribdMatch && scribdMatch[1]) {
        return "https://www.scribd.com/document/" + scribdMatch[1];
      }
      for (const key of Array.from(parsed.searchParams.keys())) {
        if (TRACKING_PARAMS.has(key.toLowerCase())) {
          parsed.searchParams.delete(key);
        }
      }
      return parsed.origin + parsed.pathname.replace(/\/+$/, "") + parsed.search;
    } catch {
      return httpsUrl;
    }
  }

  /**
   * Removes Scribd numeric document/presentation IDs and query strings from URLs before text matching
   * so platform-assigned document IDs cannot masquerade as a 10-digit Student ID.
   */
  function extractSafeUrlSlugText(httpsUrl) {
    try {
      const parsed = new URL(httpsUrl);
      let pathText = parsed.pathname;
      if (parsed.hostname === "www.scribd.com") {
        pathText = pathText.replace(/^\/(?:document|doc|presentation)\/\d+\/?/i, "/");
      }
      return pathText.replace(/[-_/]+/g, " ").trim();
    } catch {
      return "";
    }
  }

  /**
   * Strips echoed search query strings, search page headers, form input values, meta echoes,
   * JSON query properties, and search result-count headers from raw SERP HTML/Markdown.
   */
  function stripQueryEchoes(rawText, queryContext) {
    if (!rawText || typeof rawText !== "string") {
      return "";
    }
    let cleaned = rawText
      .replace(/&quot;|&#34;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'");

    // 1. Strip HTML <title> and <h1> search header blocks
    cleaned = cleaned.replace(
      /<(?:title|h1)\b[^>]*>[\s\S]{0,300}?(?:Search results|Results for|results? for|Kết quả tìm kiếm|kết quả cho|Resultados|resultados? para|Hasil pencarian|hasil untuk|\/search\?)[\s\S]{0,300}?<\/(?:title|h1)>/gi,
      " "
    );

    // 2. Strip <input ...> and <meta ...> attributes echoing search terms
    cleaned = cleaned.replace(/<input\b[^>]*>/gi, " ");
    cleaned = cleaned.replace(/<meta\b[^>]*>/gi, " ");

    // 3. Strip JSON-embedded query properties ("query":"...", "searchQuery":"...")
    cleaned = cleaned.replace(
      /"(?:query|searchQuery|rawQuery|searchTerm)"\s*:\s*"[^"\n\r]{1,200}"/gi,
      " "
    );

    // 4. Strip explicit queryContext string first:
    //    - Always strip exact quoted queryText (e.g. '"1020304050"' or '"1020304050" "Name"').
    //    - Only strip unquoted text globally when it is a multi-token combined query (contains whitespace),
    //      never stripping a bare 10-digit ID globally across genuine SERP snippets.
    if (queryContext) {
      const qText = typeof queryContext === "string" ? queryContext : queryContext.queryText;
      if (qText && typeof qText === "string" && qText.trim().length >= 10) {
        const trimmedQ = qText.trim();
        cleaned = cleaned.replace(new RegExp(escapeRegExp(trimmedQ), "gi"), " ");
        const unquoted = trimmedQ.replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
        if (/\s/.test(unquoted) && unquoted.length >= 13) {
          cleaned = cleaned.replace(new RegExp(escapeRegExp(unquoted), "gi"), " ");
        }
      }
    }

    // 5. Strip search header & result-count phrases in plain text / Markdown / HTML
    cleaned = cleaned.replace(
      /(?:(?:\d+\s+)?(?:Search\s+)?results?\s+for|Showing\s+results\s+for|Including\s+results\s+for|Did\s+you\s+mean|(?:\d+\s+)?Kết\s+quả\s+(?:tìm\s+kiếm\s+)?cho|(?:\d+\s+)?Resultados\s+(?:de\s+búsqueda\s+)?para|(?:\d+\s+)?Hasil\s+(?:pencarian\s+)?untuk)\s*[:\-]?\s*(?:["“”«»][^"“”«»<\n\r]{1,160}["“”«»]\s*)+/gi,
      " "
    );
    cleaned = cleaned.replace(
      /(?:(?:\d+\s+)?(?:Search\s+)?results?\s+for|Showing\s+results\s+for|Including\s+results\s+for|Did\s+you\s+mean|(?:\d+\s+)?Kết\s+quả\s+(?:tìm\s+kiếm\s+)?cho|(?:\d+\s+)?Resultados\s+(?:de\s+búsqueda\s+)?para|(?:\d+\s+)?Hasil\s+(?:pencarian\s+)?untuk)\s*[:\-]?\s*[^\n\r<.?!]{0,160}/gi,
      " "
    );

    // 6. Strip quoted combined query patterns ("<10-digit-id>" "<name>")
    cleaned = cleaned.replace(
      /["“”]\d{10}["“”]\s+["“”][^"“”\n\r<]{2,80}["“”]/g,
      " "
    );

    // 7. Strip search engine query URL echoes
    cleaned = cleaned.replace(
      /https?:\/\/[^\s"'<>)]+\/search\?(?:query|p|q)=[^\s"'<>)]+/gi,
      " "
    );

    return cleaned;
  }

  /**
   * Detects upstream block pages, CAPTCHA gates, rate-limits, or proxy error payloads.
   */
  function detectBlockOrErrorResponse(rawText, meta) {
    if (meta && typeof meta.httpCode === "number" && meta.httpCode >= 400) {
      return { isBlocked: true, reason: "Upstream HTTP " + meta.httpCode };
    }
    if (!rawText || typeof rawText !== "string" || rawText.trim().length < 30) {
      return { isBlocked: true, reason: "Empty or truncated response" };
    }
    const bounded = rawText.slice(0, MAX_PAYLOAD_CHARS);
    for (const pattern of BLOCK_OR_ERROR_PATTERNS) {
      if (pattern.test(bounded)) {
        return { isBlocked: true, reason: "Blocked or challenge page detected" };
      }
    }
    return { isBlocked: false, reason: "" };
  }

  /**
   * Distinguishes recognized search responses (results or explicit empty SERP) from unrecognized/unparseable payloads.
   */
  function detectRecognizedSerpResponse(rawText, trackName, extractedCandidates) {
    if (Array.isArray(extractedCandidates) && extractedCandidates.length > 0) {
      return { recognized: true, kind: "results" };
    }
    if (!rawText || typeof rawText !== "string") {
      return { recognized: false, kind: "unrecognized" };
    }
    const bounded = rawText.slice(0, MAX_PAYLOAD_CHARS);
    for (const pattern of RECOGNIZED_EMPTY_SERP_PATTERNS) {
      if (pattern.test(bounded)) {
        return { recognized: true, kind: "empty" };
      }
    }
    if (trackName === "web" && /searchCenterMiddle|web\s+results/i.test(bounded)) {
      return { recognized: true, kind: "empty" };
    }
    return { recognized: false, kind: "unrecognized" };
  }

  function sliceBoundedContext(text, startIdx, endIdx) {
    const rawSlice = text.slice(Math.max(0, startIdx), Math.min(text.length, endIdx));
    return rawSlice.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  /**
   * Parses raw HTML or Markdown SERP text into candidate items `{ url, title, snippet }`
   * without dangerous DOM sinks and without cross-candidate text bleeding.
   */
  function extractCandidatesFromResponse(rawPayload, queryContext) {
    if (!rawPayload || typeof rawPayload !== "string") {
      return [];
    }
    const boundedRaw = rawPayload.slice(0, MAX_PAYLOAD_CHARS);
    if (detectBlockOrErrorResponse(boundedRaw).isBlocked) {
      return [];
    }
    for (const emptyPattern of RECOGNIZED_EMPTY_SERP_PATTERNS) {
      if (emptyPattern.test(boundedRaw) && !/www\.scribd\.com\/(?:document|doc|presentation)\/\d+/i.test(boundedRaw) && !/<a\b[^>]*href=/i.test(boundedRaw)) {
        return [];
      }
    }

    const bounded = stripQueryEchoes(boundedRaw, queryContext);
    const candidatesByKey = new Map();

    function addCandidate(rawHref, titleText, contextText) {
      const cleanUrl = sanitizeHttpsUrl(rawHref);
      if (!cleanUrl || isIgnoredSearchEngineUrl(cleanUrl)) {
        return;
      }
      const cleanTitle = stripQueryEchoes(titleText || "", queryContext).replace(/\s+/g, " ").trim();
      const cleanContext = stripQueryEchoes(contextText || "", queryContext).replace(/\s+/g, " ").trim();
      const key = getCanonicalDedupeKey(cleanUrl);
      const existing = candidatesByKey.get(key);
      if (!existing) {
        candidatesByKey.set(key, {
          url: cleanUrl,
          title: cleanTitle.slice(0, 300),
          snippet: cleanContext.slice(0, 1200)
        });
      } else {
        if (cleanUrl.length > existing.url.length) {
          existing.url = cleanUrl;
        }
        if (cleanTitle && !existing.title.includes(cleanTitle)) {
          existing.title = (existing.title + " " + cleanTitle).slice(0, 500);
        }
        if (cleanContext && !existing.snippet.includes(cleanContext)) {
          existing.snippet = (existing.snippet + " " + cleanContext).slice(0, 2000);
        }
      }
    }

    // 1. Browser DOMParser extraction (inert document, zero script execution)
    let domParserMatchedAny = false;
    if (typeof DOMParser !== "undefined") {
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(bounded, "text/html");
        const anchors = doc.querySelectorAll("a[href]");
        for (const anchor of anchors) {
          if (anchor.closest("header, nav, footer")) {
            continue;
          }
          const rawHref = anchor.getAttribute("href");
          if (!rawHref) {
            continue;
          }
          const title = (anchor.textContent || "").replace(/\s+/g, " ").trim();
          let container = anchor.closest("li, article, .algo, .dd, .result, .b_algo, .snippet, tr");
          if (!container) {
            const closestDiv = anchor.closest("div");
            if (
              closestDiv &&
              closestDiv.querySelectorAll("a[href]").length <= 2 &&
              !closestDiv.querySelector("h1")
            ) {
              container = closestDiv;
            } else {
              container = anchor.parentElement;
            }
          }
          const context = container
            ? (container.textContent || "").replace(/\s+/g, " ").trim()
            : title;
          const prevSize = candidatesByKey.size;
          addCandidate(rawHref, title, context);
          if (candidatesByKey.size > prevSize) {
            domParserMatchedAny = true;
          }
        }
      } catch {
        // Fallback to regex extraction below
      }
    }

    if (domParserMatchedAny) {
      return Array.from(candidatesByKey.values());
    }

    // 2. Markdown link extraction (Jina Reader output)
    const mdLinkRegex = /\[([^\]]{1,240})\]\((https?:\/\/[^\s)]{1,2048})\)/g;
    let match;
    while ((match = mdLinkRegex.exec(bounded)) !== null) {
      if (match.index > 0 && bounded[match.index - 1] === "!") {
        continue;
      }
      const prevLineBreak = bounded.lastIndexOf("\n", match.index);
      const nextMdLink = bounded.indexOf("](http", match.index + match[0].length);
      const start = Math.max(prevLineBreak !== -1 ? prevLineBreak : 0, match.index - 180);
      const endLimit = nextMdLink !== -1 ? Math.min(nextMdLink, match.index + match[0].length + 280) : match.index + match[0].length + 280;
      addCandidate(match[2], match[1], sliceBoundedContext(bounded, start, endLimit));
    }

    function getHtmlRecordBounds(text, index, matchLen) {
      const prevOpen = Math.max(
        text.lastIndexOf("<li", index),
        text.lastIndexOf("<article", index),
        text.lastIndexOf("<tr", index)
      );
      const nextLi = text.indexOf("</li>", index);
      const nextArticle = text.indexOf("</article>", index);
      const nextTr = text.indexOf("</tr>", index);
      const nextClose = Math.min(
        nextLi !== -1 ? nextLi : text.length,
        nextArticle !== -1 ? nextArticle : text.length,
        nextTr !== -1 ? nextTr : text.length
      );
      return {
        start: Math.max(prevOpen !== -1 ? prevOpen : 0, index - 160),
        end: Math.min(nextClose, index + matchLen + 320)
      };
    }

    // 3. Extract href="..." attributes (for Node/non-DOM environments)
    const hrefRegex = /href=["']([^"']{1,2048})["']/gi;
    while ((match = hrefRegex.exec(bounded)) !== null) {
      const bounds = getHtmlRecordBounds(bounded, match.index, match[0].length);
      addCandidate(match[1], "", sliceBoundedContext(bounded, bounds.start, bounds.end));
    }

    // 4. Direct Scribd document URLs in plain text (only if not already discovered from DOM/Markdown/href)
    const directUrlRegex = /https?:\/\/(?:[a-z0-9-]+\.)*scribd\.com\/(?:document|doc|presentation)\/\d+(?:\/[a-zA-Z0-9_-]+)?/gi;
    while ((match = directUrlRegex.exec(bounded)) !== null) {
      if (match.index > 0 && bounded[match.index - 1] === "!") {
        continue;
      }
      const cleanDirect = sanitizeHttpsUrl(match[0]);
      if (!cleanDirect || candidatesByKey.has(getCanonicalDedupeKey(cleanDirect))) {
        continue;
      }
      const bounds = getHtmlRecordBounds(bounded, match.index, match[0].length);
      addCandidate(match[0], "Scribd Document", sliceBoundedContext(bounded, bounds.start, bounds.end));
    }

    return Array.from(candidatesByKey.values());
  }

  /**
   * Conservative Verdict Engine (`POTENTIAL_MATCH`, `ID_ONLY`, `NAME_ONLY`).
   * Never uses result-count shortcuts and never retains raw snippets or third-party PII (CWE-200).
   */
  function evaluateCandidateVerdict(candidate, studentId, studentName) {
    if (!candidate || !candidate.url) {
      return null;
    }
    const cleanUrl = sanitizeHttpsUrl(candidate.url);
    if (!cleanUrl || isIgnoredSearchEngineUrl(cleanUrl)) {
      return null;
    }

    const urlSlugText = extractSafeUrlSlugText(cleanUrl);
    const searchableSegments = [
      candidate.title || "",
      candidate.snippet || "",
      candidate.bodyText || "",
      urlSlugText
    ].filter(Boolean);
    const searchableText = searchableSegments.join("\n");

    const hasId = containsExactStudentId(searchableText, studentId);
    const hasName = containsNormalizedStudentName(searchableText, studentName);

    if (!hasId && !hasName) {
      return null;
    }

    const sourceLabel = classifySource(cleanUrl);

    if (hasId && hasName) {
      const cooccurrence = checkRecordProximity(searchableText, studentId, studentName);
      const isNearby = cooccurrence === "nearby";
      return {
        url: cleanUrl,
        sourceName: sourceLabel,
        verdict: "POTENTIAL_MATCH",
        verdictLabelEn: "POTENTIAL MATCH",
        verdictLabelVi: "CÓ THỂ KHỚP",
        cooccurrence: cooccurrence,
        hasId: true,
        hasName: true,
        matchedFieldsEn: isNearby
          ? "ID + Name (near each other)"
          : "ID + Name (separate sections)",
        matchedFieldsVi: isNearby
          ? "MSSV + Họ tên (gần nhau)"
          : "MSSV + Họ tên (tách biệt)",
        reasonEn: isNearby
          ? "Potential match: both your 10-digit Student ID and normalized name appear near each other in this source. Open the link directly to confirm whether it refers to you."
          : "Potential match (separate sections): your 10-digit Student ID and normalized name both appear in this source, but in separate sections or records and may belong to different individuals. Open the link to verify.",
        reasonVi: isNearby
          ? "Có thể khớp: cả Mã số sinh viên (10 chữ số) và Họ tên đã chuẩn hóa xuất hiện gần nhau trong nguồn này. Hãy mở liên kết để tự xác nhận có đúng là hồ sơ của bạn không."
          : "Có thể khớp (ở các phần tách biệt): Mã số sinh viên 10 chữ số và Họ tên đều xuất hiện trong cùng tài liệu nhưng ở các dòng/phần khác nhau và có thể thuộc về hai người khác nhau. Cần mở liên kết để kiểm tra trực tiếp."
      };
    }

    if (hasId && !hasName) {
      const skippedCap = Boolean(candidate.deepVerifySkipped);
      return {
        url: cleanUrl,
        sourceName: sourceLabel,
        verdict: "ID_ONLY",
        verdictLabelEn: "ID-ONLY MATCH",
        verdictLabelVi: "CHỈ KHỚP MSSV",
        cooccurrence: "none",
        hasId: true,
        hasName: false,
        matchedFieldsEn: "Student ID only",
        matchedFieldsVi: "Chỉ khớp MSSV",
        reasonEn: skippedCap
          ? "ID-only match: the 10-digit number matched in the preview, and automatic deep inspection reached its per-search document cap. Check the source manually."
          : "ID-only match: the 10-digit number matched, but your name was not confirmed in the retrieved text (may be an unrelated 10-digit number or a truncated roster; manual check recommended).",
        reasonVi: skippedCap
          ? "Chỉ khớp MSSV: chuỗi 10 chữ số xuất hiện trong bản xem trước và lượt kiểm tra sâu tự động đã đạt giới hạn số tài liệu. Bạn nên mở liên kết kiểm tra thủ công."
          : "Chỉ khớp MSSV: tìm thấy chuỗi 10 chữ số nhưng chưa xác nhận được họ tên trong phần văn bản tải về (có thể là mã số khác trùng dãy số hoặc danh sách bị cắt ngắn; nên kiểm tra thủ công)."
      };
    }

    return {
      url: cleanUrl,
      sourceName: sourceLabel,
      verdict: "NAME_ONLY",
      verdictLabelEn: "NAME-ONLY MATCH",
      verdictLabelVi: "CHỈ KHỚP HỌ TÊN",
      cooccurrence: "none",
      hasId: false,
      hasName: true,
      matchedFieldsEn: "Student Name only",
      matchedFieldsVi: "Chỉ khớp Họ tên",
      reasonEn: "Name-only match: a matching normalized name was found without your 10-digit Student ID (could be another person with the same name; check manually if concerned).",
      reasonVi: "Chỉ khớp họ tên: tìm thấy họ tên trùng khớp nhưng không thấy Mã số sinh viên 10 chữ số của bạn (có thể là người trùng tên; hãy tự kiểm tra nếu cần)."
    };
  }

  const api = {
    REGIONAL_SCRIBD_HOSTS: REGIONAL_SCRIBD_HOSTS,
    IGNORED_SEARCH_HOSTS: IGNORED_SEARCH_HOSTS,
    TRACKING_PARAMS: TRACKING_PARAMS,
    unwrapSearchRedirectUrl: unwrapSearchRedirectUrl,
    sanitizeHttpsUrl: sanitizeHttpsUrl,
    isIgnoredSearchEngineUrl: isIgnoredSearchEngineUrl,
    classifySource: classifySource,
    getCanonicalDedupeKey: getCanonicalDedupeKey,
    extractSafeUrlSlugText: extractSafeUrlSlugText,
    stripQueryEchoes: stripQueryEchoes,
    detectBlockOrErrorResponse: detectBlockOrErrorResponse,
    detectRecognizedSerpResponse: detectRecognizedSerpResponse,
    extractCandidatesFromResponse: extractCandidatesFromResponse,
    evaluateCandidateVerdict: evaluateCandidateVerdict
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else if (rootScope) {
    rootScope.OUExposureModules = rootScope.OUExposureModules || {};
    rootScope.OUExposureModules.verdict = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
