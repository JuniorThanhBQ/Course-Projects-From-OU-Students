/**
 * Bounded, resilient client-side search pipeline with block-page detection,
 * per-attempt/overall timeouts, request budget caps, and track status reporting.
 * Pure Vanilla ES2022. Zero external runtime dependencies.
 */

(function initSearchModule(rootScope) {
  "use strict";

  const validation =
    typeof require === "function"
      ? require("./validation.js")
      : rootScope && rootScope.OUExposureModules && rootScope.OUExposureModules.validation;
  const verdict =
    typeof require === "function"
      ? require("./verdict.js")
      : rootScope && rootScope.OUExposureModules && rootScope.OUExposureModules.verdict;

  const MAX_PAYLOAD_CHARS = validation.MAX_PAYLOAD_CHARS;
  const normalizeText = validation.normalizeText;
  const containsExactStudentId = validation.containsExactStudentId;
  const containsNormalizedStudentName = validation.containsNormalizedStudentName;

  const sanitizeHttpsUrl = verdict.sanitizeHttpsUrl;
  const isIgnoredSearchEngineUrl = verdict.isIgnoredSearchEngineUrl;
  const getCanonicalDedupeKey = verdict.getCanonicalDedupeKey;
  const stripQueryEchoes = verdict.stripQueryEchoes;
  const detectBlockOrErrorResponse = verdict.detectBlockOrErrorResponse;
  const detectRecognizedSerpResponse = verdict.detectRecognizedSerpResponse;
  const extractCandidatesFromResponse = verdict.extractCandidatesFromResponse;
  const evaluateCandidateVerdict = verdict.evaluateCandidateVerdict;

  const PER_ATTEMPT_TIMEOUT_MS = 7000;
  const WEB_TRACK_TIMEOUT_MS = 9000;
  const MAX_TOTAL_SEARCH_MS = 28000;
  const MAX_REQUESTS_PER_SEARCH = 18;
  const MAX_DEEP_VERIFY_DOCS = 4;

  const SCRIBD_SEARCH_MIRRORS = [
    "https://vi.scribd.com",
    "https://id.scribd.com",
    "https://pt.scribd.com",
    "https://es.scribd.com",
    "https://fr.scribd.com",
    "https://de.scribd.com",
    "https://www.scribd.com"
  ];

  const VERDICT_SORT_RANK = {
    POTENTIAL_MATCH: 0,
    ID_ONLY: 1,
    NAME_ONLY: 2
  };

  function sortFindings(findings) {
    return findings.sort((a, b) => {
      const rankDiff = (VERDICT_SORT_RANK[a.verdict] ?? 9) - (VERDICT_SORT_RANK[b.verdict] ?? 9);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      if (a.verdict === "POTENTIAL_MATCH" && b.verdict === "POTENTIAL_MATCH") {
        const proxA = a.cooccurrence === "nearby" ? 0 : 1;
        const proxB = b.cooccurrence === "nearby" ? 0 : 1;
        if (proxA !== proxB) {
          return proxA - proxB;
        }
      }
      return a.url.localeCompare(b.url);
    });
  }

  /**
   * Builds proxy-wrapped URLs for an HTTPS target URL.
   * Rejects non-HTTPS, local/IP, or gateway-loop URLs before wrapping.
   */
  function buildProxyGateways(targetUrl) {
    if (!targetUrl || typeof targetUrl !== "string") {
      return [];
    }
    let validatedTarget;
    try {
      const parsed = new URL(targetUrl.trim());
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
        return [];
      }
      if (parsed.port && parsed.port !== "443") {
        return [];
      }
      const hostLower = parsed.hostname.toLowerCase();
      if (
        !hostLower.includes(".") ||
        hostLower === "r.jina.ai" ||
        hostLower === "api.codetabs.com" ||
        hostLower === "api.allorigins.win"
      ) {
        return [];
      }
      validatedTarget = parsed.href;
    } catch {
      return [];
    }

    const encoded = encodeURIComponent(validatedTarget);
    return [
      {
        id: "jina",
        name: "Jina Reader",
        url: "https://r.jina.ai/" + validatedTarget,
        isJsonWrapper: false
      },
      {
        id: "codetabs",
        name: "CodeTabs Proxy",
        url: "https://api.codetabs.com/v1/proxy?quest=" + encoded,
        isJsonWrapper: false
      },
      {
        id: "allorigins",
        name: "AllOrigins JSON",
        url: "https://api.allorigins.win/get?url=" + encoded,
        isJsonWrapper: true
      }
    ];
  }

  /**
   * Builds Track 1 (Scribd regional mirror) search URLs using a non-overlapping stride of 2.
   */
  function buildScribdTrackUrls(queryText, mirrorIndexOffset) {
    const q = encodeURIComponent(queryText);
    const offset = typeof mirrorIndexOffset === "number" ? mirrorIndexOffset : 0;
    const baseIndex = (offset * 2) % SCRIBD_SEARCH_MIRRORS.length;
    const mirror1 = SCRIBD_SEARCH_MIRRORS[baseIndex];
    const mirror2 = SCRIBD_SEARCH_MIRRORS[(baseIndex + 1) % SCRIBD_SEARCH_MIRRORS.length];

    return [
      {
        engine: "Scribd Index (" + mirror1 + ")",
        url: mirror1 + "/search?query=" + q,
        isScribdDirectSearch: true,
        track: "scribd",
        timeoutMs: PER_ATTEMPT_TIMEOUT_MS
      },
      {
        engine: "Scribd Mirror (" + mirror2 + ")",
        url: mirror2 + "/search?query=" + q,
        isScribdDirectSearch: true,
        track: "scribd",
        timeoutMs: PER_ATTEMPT_TIMEOUT_MS
      }
    ];
  }

  /**
   * Builds Track 2 (General Web & Academic Repository) search URLs (Yahoo Web Search).
   */
  function buildWebTrackUrls(queryText) {
    const q = encodeURIComponent(queryText);
    return [
      {
        engine: "Yahoo Search",
        url: "https://search.yahoo.com/search?p=" + q + "&n=15",
        isScribdDirectSearch: false,
        track: "web",
        timeoutMs: WEB_TRACK_TIMEOUT_MS
      }
    ];
  }

  function buildSearchEngineUrls(queryText, mirrorIndexOffset) {
    return buildScribdTrackUrls(queryText, mirrorIndexOffset).concat(buildWebTrackUrls(queryText));
  }

  function createTypedError(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  /**
   * Executes a single CORS-simple GET request with `credentials: "omit"`,
   * `referrerPolicy: "no-referrer"`, and `cache: "no-store"`.
   */
  async function fetchViaGateway(gateway, parentSignal, fetchImpl, timeoutMs) {
    const effectiveFetch = fetchImpl || (typeof fetch !== "undefined" ? fetch : null);
    if (!effectiveFetch) {
      throw createTypedError("Fetch API unavailable", "UNAVAILABLE");
    }
    if (parentSignal && parentSignal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const effectiveTimeoutMs =
      typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : PER_ATTEMPT_TIMEOUT_MS;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, effectiveTimeoutMs);
    const onParentAbort = () => controller.abort();
    if (parentSignal) {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }

    try {
      const response = await effectiveFetch(gateway.url, {
        method: "GET",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: controller.signal
      });
      if (!response.ok) {
        const code = response.status === 429 ? "RATE_LIMITED" : response.status === 403 ? "BLOCKED" : "HTTP_ERROR";
        throw createTypedError("HTTP " + response.status, code);
      }

      const rawText = await response.text();
      if (gateway.isJsonWrapper) {
        let parsedJson;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw createTypedError("Invalid JSON wrapper", "UNRECOGNIZED");
        }
        const wrappedHttpCode =
          parsedJson && parsedJson.status && typeof parsedJson.status.http_code === "number"
            ? parsedJson.status.http_code
            : 200;
        const innerContents = parsedJson && typeof parsedJson.contents === "string" ? parsedJson.contents : "";
        const blockCheck = detectBlockOrErrorResponse(innerContents, { httpCode: wrappedHttpCode });
        if (blockCheck.isBlocked) {
          throw createTypedError(blockCheck.reason, wrappedHttpCode === 429 ? "RATE_LIMITED" : "BLOCKED");
        }
        return innerContents.slice(0, MAX_PAYLOAD_CHARS);
      }

      const blockCheck = detectBlockOrErrorResponse(rawText);
      if (blockCheck.isBlocked) {
        throw createTypedError(blockCheck.reason, "BLOCKED");
      }
      return rawText.slice(0, MAX_PAYLOAD_CHARS);
    } catch (err) {
      if (timedOut) {
        throw createTypedError("Gateway attempt timed out", "TIMEOUT");
      }
      if (err && err.name === "AbortError") {
        throw err;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  /**
   * Fetches a target URL across the configured fallback gateways, respecting budget and abort signal.
   */
  async function fetchTargetWithFallback(targetUrl, parentSignal, fetchImpl, timeoutMs, budgetState) {
    const gateways = buildProxyGateways(targetUrl);
    if (gateways.length === 0) {
      throw createTypedError("Invalid target URL", "INVALID_URL");
    }

    let sawBlocked = false;
    let sawTimeout = false;
    let sawFailed = false;

    for (let i = 0; i < gateways.length; i += 1) {
      if (parentSignal && parentSignal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const gateway = gateways[i];
      if (budgetState && budgetState.rateLimitedGateways.has(gateway.id)) {
        continue;
      }
      if (budgetState && budgetState.used >= budgetState.max) {
        throw createTypedError("Request budget exhausted", "BUDGET_EXHAUSTED");
      }
      if (budgetState) {
        budgetState.used += 1;
      }

      try {
        const text = await fetchViaGateway(gateway, parentSignal, fetchImpl, timeoutMs);
        if (text) {
          return { text: text, gatewayId: gateway.id };
        }
      } catch (err) {
        if (err && err.name === "AbortError" && parentSignal && parentSignal.aborted) {
          throw err;
        }
        if (err && err.code === "RATE_LIMITED" && budgetState) {
          budgetState.rateLimitedGateways.add(gateway.id);
          sawBlocked = true;
        } else if (err && err.code === "BLOCKED") {
          sawBlocked = true;
        } else if (err && err.code === "TIMEOUT") {
          sawTimeout = true;
        } else {
          sawFailed = true;
        }
      }
    }

    const code = sawBlocked ? "BLOCKED" : sawTimeout ? "TIMEOUT" : sawFailed ? "FAILED" : "FAILED";
    throw createTypedError("Gateway failed for target", code);
  }

  /**
   * Runs Track 1 (Scribd mirrors) and Track 2 (Yahoo Web Search) concurrently for one query.
   */
  async function executeSearchQuery(queryObj, mirrorOffset, parentSignal, fetchImpl, onTrackCandidates, budgetState) {
    const queryText = typeof queryObj === "string" ? queryObj : queryObj.text;
    const isCombinedIdAndNameQuery = Boolean(queryObj && queryObj.isCombined);
    const isIdOnlyQuery = Boolean(queryObj && queryObj.isIdOnly);
    const includeWebTrack =
      queryObj && typeof queryObj === "object" && "includeWebTrack" in queryObj
        ? Boolean(queryObj.includeWebTrack)
        : true;

    const engines = buildSearchEngineUrls(queryText, mirrorOffset);
    const scribdEngines = engines.filter((e) => e.isScribdDirectSearch);
    const webEngines = includeWebTrack ? engines.filter((e) => !e.isScribdDirectSearch) : [];

    const collectedCandidates = [];
    const querySummary = {
      anyGatewayResponded: false,
      anyRecognizedSearch: false,
      anyBlocked: false,
      anyUnrecognized: false,
      anyFailed: false,
      anyTimedOut: false,
      scribdOutcome: "skipped",
      webOutcome: "skipped"
    };

    async function runTrack(trackName, trackEngines) {
      if (trackEngines.length === 0) {
        return;
      }
      const trackCandidates = [];
      let trackRecognized = false;
      let trackBlocked = false;
      let trackUnrecognized = false;
      let trackTimedOut = false;

      for (let i = 0; i < trackEngines.length; i += 1) {
        if (parentSignal && parentSignal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const eng = trackEngines[i];
        try {
          const result = await fetchTargetWithFallback(
            eng.url,
            parentSignal,
            fetchImpl,
            eng.timeoutMs || PER_ATTEMPT_TIMEOUT_MS,
            budgetState
          );
          if (result && result.text) {
            querySummary.anyGatewayResponded = true;
            const parsed = extractCandidatesFromResponse(result.text, { queryText: queryText });
            const recognition = detectRecognizedSerpResponse(result.text, trackName, parsed);
            if (!recognition.recognized) {
              trackUnrecognized = true;
              continue;
            }
            trackRecognized = true;
            querySummary.anyRecognizedSearch = true;
            for (const item of parsed) {
              item.fromCombinedQuery = isCombinedIdAndNameQuery;
              item.fromIdOnlyQuery = isIdOnlyQuery;
              item.track = trackName;
              trackCandidates.push(item);
              collectedCandidates.push(item);
            }
            break;
          }
        } catch (err) {
          if (err && err.name === "AbortError" && parentSignal && parentSignal.aborted) {
            throw err;
          }
          if (err && err.code === "BLOCKED") {
            trackBlocked = true;
          } else if (err && err.code === "TIMEOUT") {
            trackTimedOut = true;
          }
        }
      }

      if (!trackRecognized) {
        if (trackBlocked) {
          querySummary.anyBlocked = true;
          querySummary[trackName + "Outcome"] = "blocked";
        } else if (trackUnrecognized) {
          querySummary.anyUnrecognized = true;
          querySummary[trackName + "Outcome"] = "unrecognized";
        } else if (trackTimedOut) {
          querySummary.anyTimedOut = true;
          querySummary.anyFailed = true;
          querySummary[trackName + "Outcome"] = "timedOut";
        } else {
          querySummary.anyFailed = true;
          querySummary[trackName + "Outcome"] = "failed";
        }
      } else {
        querySummary[trackName + "Outcome"] = trackCandidates.length > 0 ? "results" : "empty";
      }

      if (typeof onTrackCandidates === "function") {
        onTrackCandidates(trackName, trackCandidates, trackRecognized);
      }
    }

    await Promise.allSettled([
      runTrack("scribd", scribdEngines),
      runTrack("web", webEngines)
    ]);

    return {
      anyGatewayResponded: querySummary.anyGatewayResponded,
      anyRecognizedSearch: querySummary.anyRecognizedSearch,
      anyNetworkSuccess: querySummary.anyRecognizedSearch,
      anyBlocked: querySummary.anyBlocked,
      anyUnrecognized: querySummary.anyUnrecognized,
      anyFailed: querySummary.anyFailed,
      anyTimedOut: querySummary.anyTimedOut,
      scribdOutcome: querySummary.scribdOutcome,
      webOutcome: querySummary.webOutcome,
      candidates: collectedCandidates
    };
  }

  /**
   * Orchestrates bounded Multi-Track exposure discovery & deep document verification.
   */
  async function runExposureSearch(studentId, studentName, options) {
    const opts = options || {};
    const externalSignal = opts.signal || null;
    if (externalSignal && externalSignal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : function () {};
    const onPartialFindings = typeof opts.onPartialFindings === "function" ? opts.onPartialFindings : null;
    const fetchImpl = opts.fetchImpl || null;
    const maxRequests =
      typeof opts.maxRequests === "number" && opts.maxRequests > 0
        ? opts.maxRequests
        : MAX_REQUESTS_PER_SEARCH;
    const maxTotalMs =
      typeof opts.maxTotalMs === "number" && opts.maxTotalMs > 0
        ? opts.maxTotalMs
        : MAX_TOTAL_SEARCH_MS;

    const runController = new AbortController();
    let deadlineReached = false;
    const deadlineTimer = setTimeout(() => {
      deadlineReached = true;
      runController.abort();
    }, maxTotalMs);
    const onExternalAbort = () => runController.abort();
    if (externalSignal) {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    try {
      const budgetState = {
        used: 0,
        max: maxRequests,
        rateLimitedGateways: new Set()
      };

      const normalizedName = normalizeText(studentName);
      const queries = [
        {
          label: "Combined exact Student ID + Name query",
          text: '"' + studentId + '" "' + studentName + '"',
          isCombined: true,
          isIdOnly: false,
          mirrorOffset: 0,
          includeWebTrack: true
        },
        {
          label: "Exact 10-digit Student ID broad discovery query",
          text: '"' + studentId + '"',
          isCombined: false,
          isIdOnly: true,
          mirrorOffset: 1,
          includeWebTrack: true
        }
      ];

      if (normalizedName !== studentName.toLowerCase()) {
        queries.push({
          label: "Normalized Vietnamese ASCII ID + Name query",
          text: '"' + studentId + '" "' + normalizedName + '"',
          isCombined: true,
          isIdOnly: false,
          mirrorOffset: 2,
          includeWebTrack: false
        });
      }

      onProgress({
        en: "Querying public document indices via read-only HTTPS gateways…",
        vi: "Đang truy vấn chỉ mục công khai qua các cổng HTTPS chỉ đọc…"
      });

      const partialByKey = new Map();
      let scribdTrackCompletedCount = 0;

      function handleTrackCandidates(trackName, trackCandidates) {
        if (runController.signal.aborted) {
          return;
        }
        for (const cand of trackCandidates) {
          const key = getCanonicalDedupeKey(cand.url);
          const existing = partialByKey.get(key);
          if (!existing) {
            partialByKey.set(key, {
              url: cand.url,
              title: cand.title || "",
              snippet: cand.snippet || "",
              bodyText: ""
            });
          } else {
            existing.title = (existing.title + " " + (cand.title || "")).slice(0, 600);
            existing.snippet = (existing.snippet + " " + (cand.snippet || "")).slice(0, 2400);
          }
        }

        if (trackName === "scribd") {
          scribdTrackCompletedCount += 1;
          if (scribdTrackCompletedCount === 1) {
            onProgress({
              en: "Scanning public web indices & ou.edu.vn portals…",
              vi: "Đang đối chiếu chỉ mục web công khai & cổng ou.edu.vn…"
            });
          }
          if (onPartialFindings) {
            const preliminary = [];
            for (const candidate of partialByKey.values()) {
              const evaluated = evaluateCandidateVerdict(candidate, studentId, studentName);
              if (evaluated) {
                preliminary.push(evaluated);
              }
            }
            if (preliminary.length > 0) {
              sortFindings(preliminary);
              onPartialFindings(preliminary);
            }
          }
        }
      }

      const querySettled = await Promise.allSettled(
        queries.map((q) =>
          executeSearchQuery(q, q.mirrorOffset, runController.signal, fetchImpl, handleTrackCandidates, budgetState)
        )
      );

      if (externalSignal && externalSignal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      let anyGatewayResponded = false;
      let anyRecognizedSearch = false;
      let anyBlocked = false;
      let anyUnrecognized = false;
      let anyFailed = deadlineReached;
      const trackStats = {
        scribd: { results: 0, empty: 0, blocked: 0, unrecognized: 0, failed: 0 },
        web: { results: 0, empty: 0, blocked: 0, unrecognized: 0, failed: 0 },
        deepVerify: { attempted: 0, succeeded: 0, failed: 0 }
      };
      const mergedByKey = new Map();

      for (const outcome of querySettled) {
        if (outcome.status === "fulfilled" && outcome.value) {
          const val = outcome.value;
          if (val.anyGatewayResponded) anyGatewayResponded = true;
          if (val.anyRecognizedSearch) anyRecognizedSearch = true;
          if (val.anyBlocked) anyBlocked = true;
          if (val.anyUnrecognized) anyUnrecognized = true;
          if (val.anyFailed) anyFailed = true;

          for (const [trackKey, outcomeKey] of [
            ["scribd", val.scribdOutcome],
            ["web", val.webOutcome]
          ]) {
            if (outcomeKey === "results") trackStats[trackKey].results += 1;
            else if (outcomeKey === "empty") trackStats[trackKey].empty += 1;
            else if (outcomeKey === "blocked") trackStats[trackKey].blocked += 1;
            else if (outcomeKey === "unrecognized") trackStats[trackKey].unrecognized += 1;
            else if (outcomeKey === "failed" || outcomeKey === "timedOut") trackStats[trackKey].failed += 1;
          }

          for (const cand of val.candidates) {
            const key = getCanonicalDedupeKey(cand.url);
            const existing = mergedByKey.get(key);
            if (!existing) {
              mergedByKey.set(key, {
                url: cand.url,
                title: cand.title || "",
                snippet: cand.snippet || "",
                bodyText: "",
                fromCombinedQuery: Boolean(cand.fromCombinedQuery),
                deepVerifySkipped: false
              });
            } else {
              if (cand.url.length > existing.url.length) {
                existing.url = cand.url;
              }
              existing.title = (existing.title + " " + (cand.title || "")).slice(0, 600);
              existing.snippet = (existing.snippet + " " + (cand.snippet || "")).slice(0, 2400);
              if (cand.fromCombinedQuery) {
                existing.fromCombinedQuery = true;
              }
            }
          }
        }
      }

      const candidatesList = Array.from(mergedByKey.values());
      const idOnlyCandidates = [];
      const nameOnlyCandidates = [];
      const unconfirmedCandidates = [];

      for (const c of candidatesList) {
        const textSoFar = [c.title, c.snippet].join(" ");
        const idFound = containsExactStudentId(textSoFar, studentId);
        const nameFound = containsNormalizedStudentName(textSoFar, studentName);
        if (idFound && nameFound) {
          continue;
        }
        if (idFound && !nameFound) {
          idOnlyCandidates.push(c);
        } else if (!idFound && nameFound) {
          nameOnlyCandidates.push(c);
        } else {
          unconfirmedCandidates.push(c);
        }
      }

      unconfirmedCandidates.sort((a, b) => Number(b.fromCombinedQuery) - Number(a.fromCombinedQuery));
      const prioritizedForDeepVerify = idOnlyCandidates
        .concat(nameOnlyCandidates)
        .concat(unconfirmedCandidates);
      const deepVerifyTargets = prioritizedForDeepVerify.slice(0, MAX_DEEP_VERIFY_DOCS);

      for (let i = MAX_DEEP_VERIFY_DOCS; i < prioritizedForDeepVerify.length; i += 1) {
        prioritizedForDeepVerify[i].deepVerifySkipped = true;
      }

      if (deepVerifyTargets.length > 0 && !runController.signal.aborted && budgetState.used < budgetState.max) {
        onProgress({
          en: "Inspecting candidate document text (capped at " + String(MAX_DEEP_VERIFY_DOCS) + " pages)…",
          vi: "Đang đối chiếu nội dung tài liệu ứng viên (tối đa " + String(MAX_DEEP_VERIFY_DOCS) + " trang)…"
        });

        await Promise.allSettled(
          deepVerifyTargets.map(async (target) => {
            if (runController.signal.aborted || budgetState.used >= budgetState.max) {
              target.deepVerifySkipped = true;
              return;
            }
            const cleanCandidateUrl = sanitizeHttpsUrl(target.url);
            if (!cleanCandidateUrl || isIgnoredSearchEngineUrl(cleanCandidateUrl)) {
              return;
            }
            trackStats.deepVerify.attempted += 1;
            try {
              const fetched = await fetchTargetWithFallback(
                cleanCandidateUrl,
                runController.signal,
                fetchImpl,
                PER_ATTEMPT_TIMEOUT_MS,
                budgetState
              );
              if (fetched && fetched.text) {
                trackStats.deepVerify.succeeded += 1;
                target.bodyText = stripQueryEchoes(fetched.text.slice(0, MAX_PAYLOAD_CHARS));
              }
            } catch (err) {
              if (err && err.name === "AbortError" && externalSignal && externalSignal.aborted) {
                throw err;
              }
              trackStats.deepVerify.failed += 1;
            }
          })
        );
      }

      if (externalSignal && externalSignal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const findings = [];
      for (const candidate of candidatesList) {
        const evaluated = evaluateCandidateVerdict(candidate, studentId, studentName);
        if (evaluated) {
          findings.push(evaluated);
        }
      }
      sortFindings(findings);

      const deepVerifyHadFailure = trackStats.deepVerify.failed > 0;
      const completeSuccess =
        anyRecognizedSearch &&
        !anyBlocked &&
        !anyUnrecognized &&
        !anyFailed &&
        !deepVerifyHadFailure;

      return {
        anyGatewayResponded: anyGatewayResponded,
        anyRecognizedSearch: anyRecognizedSearch,
        anyNetworkSuccess: anyRecognizedSearch,
        anyBlocked: anyBlocked,
        anyUnrecognized: anyUnrecognized,
        anyFailed: anyFailed || deepVerifyHadFailure,
        completeSuccess: completeSuccess,
        requestsUsed: budgetState.used,
        trackStats: trackStats,
        findings: findings
      };
    } finally {
      clearTimeout(deadlineTimer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }
  }

  const api = {
    PER_ATTEMPT_TIMEOUT_MS: PER_ATTEMPT_TIMEOUT_MS,
    WEB_TRACK_TIMEOUT_MS: WEB_TRACK_TIMEOUT_MS,
    MAX_TOTAL_SEARCH_MS: MAX_TOTAL_SEARCH_MS,
    MAX_REQUESTS_PER_SEARCH: MAX_REQUESTS_PER_SEARCH,
    MAX_DEEP_VERIFY_DOCS: MAX_DEEP_VERIFY_DOCS,
    SCRIBD_SEARCH_MIRRORS: SCRIBD_SEARCH_MIRRORS,
    buildProxyGateways: buildProxyGateways,
    buildScribdTrackUrls: buildScribdTrackUrls,
    buildWebTrackUrls: buildWebTrackUrls,
    buildSearchEngineUrls: buildSearchEngineUrls,
    fetchViaGateway: fetchViaGateway,
    fetchTargetWithFallback: fetchTargetWithFallback,
    executeSearchQuery: executeSearchQuery,
    runExposureSearch: runExposureSearch
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else if (rootScope) {
    rootScope.OUExposureModules = rootScope.OUExposureModules || {};
    rootScope.OUExposureModules.search = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
