/**
 * OU Student ID & Name Privacy Self-Check Tool — UI Controller & Public API Entry
 * Pure Vanilla ES2022. Zero external runtime dependencies, zero browser storage.
 */

(function initExposureSelfCheckApp(rootScope) {
  "use strict";

  const validation =
    typeof require === "function"
      ? require("./modules/validation.js")
      : rootScope && rootScope.OUExposureModules && rootScope.OUExposureModules.validation;
  const verdict =
    typeof require === "function"
      ? require("./modules/verdict.js")
      : rootScope && rootScope.OUExposureModules && rootScope.OUExposureModules.verdict;
  const search =
    typeof require === "function"
      ? require("./modules/search.js")
      : rootScope && rootScope.OUExposureModules && rootScope.OUExposureModules.search;
  const fluidBackdrop =
    typeof require === "function"
      ? require("./modules/fluid-backdrop.js")
      : rootScope && rootScope.OUExposureModules && rootScope.OUExposureModules.fluidBackdrop;

  const COOLDOWN_MS = 2500;
  let currentUiLang = "en";
  let fluidController = null;

  /**
   * Returns `true` ONLY when `findings` is empty AND `searchOutcome.completeSuccess === true`
   * (meaning all search tracks returned recognized responses without blocks, timeouts, or parse failures).
   */
  function shouldShowEmptyStatePanel(findings, searchOutcome) {
    if (!Array.isArray(findings) || findings.length > 0) {
      return false;
    }
    return Boolean(searchOutcome && searchOutcome.completeSuccess === true);
  }

  function clearElementChildren(el) {
    if (!el) return;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function appendBilingualText(doc, parentEl, textEn, textVi) {
    if (!parentEl) return;
    const spanEn = doc.createElement("span");
    spanEn.setAttribute("data-i18n", "en");
    spanEn.textContent = textEn;
    if (currentUiLang !== "en") {
      spanEn.hidden = true;
    }

    const spanVi = doc.createElement("span");
    spanVi.setAttribute("data-i18n", "vi");
    spanVi.setAttribute("lang", "vi");
    spanVi.textContent = textVi;
    if (currentUiLang !== "vi") {
      spanVi.hidden = true;
    }

    parentEl.appendChild(spanEn);
    parentEl.appendChild(spanVi);
  }

  function createVerdictIconSvg(doc, verdictCode) {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "badge-icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");

    if (verdictCode === "POTENTIAL_MATCH") {
      const tri = doc.createElementNS(svgNS, "path");
      tri.setAttribute("d", "M12 3L2 20h20L12 3z");
      const line = doc.createElementNS(svgNS, "path");
      line.setAttribute("d", "M12 10v4");
      const dot = doc.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", "12");
      dot.setAttribute("cy", "17");
      dot.setAttribute("r", "0.8");
      svg.appendChild(tri);
      svg.appendChild(line);
      svg.appendChild(dot);
    } else {
      const circle = doc.createElementNS(svgNS, "circle");
      circle.setAttribute("cx", "12");
      circle.setAttribute("cy", "12");
      circle.setAttribute("r", "9");
      const line = doc.createElementNS(svgNS, "path");
      line.setAttribute("d", "M12 8v5");
      const dot = doc.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", "12");
      dot.setAttribute("cy", "16");
      dot.setAttribute("r", "0.8");
      svg.appendChild(circle);
      svg.appendChild(line);
      svg.appendChild(dot);
    }
    return svg;
  }

  /**
   * Builds a single finding row DOM element using ONLY `document.createElement` and `textContent`.
   * Zero raw excerpts or third-party PII are ever rendered (CWE-79, CWE-200).
   */
  function createFindingRowElement(doc, finding, index) {
    const item = doc.createElement("article");
    const verdictClassMap = {
      POTENTIAL_MATCH: "finding-row-potential",
      ID_ONLY: "finding-row-id-only",
      NAME_ONLY: "finding-row-name-only"
    };
    const badgeClassMap = {
      POTENTIAL_MATCH: "verdict-potential",
      ID_ONLY: "verdict-id-only",
      NAME_ONLY: "verdict-name-only"
    };

    item.className = "finding-row " + (verdictClassMap[finding.verdict] || "finding-row-name-only");
    item.setAttribute("role", "listitem");

    const topBar = doc.createElement("div");
    topBar.className = "finding-top";

    const badgesGroup = doc.createElement("div");
    badgesGroup.className = "finding-badges";

    const verdictBadge = doc.createElement("span");
    verdictBadge.className = "verdict-badge " + (badgeClassMap[finding.verdict] || "verdict-name-only");
    verdictBadge.appendChild(createVerdictIconSvg(doc, finding.verdict));
    appendBilingualText(
      doc,
      verdictBadge,
      finding.verdictLabelEn || finding.verdict,
      finding.verdictLabelVi || finding.verdict
    );
    badgesGroup.appendChild(verdictBadge);

    const matchedBadge = doc.createElement("span");
    matchedBadge.className = "matched-pill";
    appendBilingualText(doc, matchedBadge, finding.matchedFieldsEn, finding.matchedFieldsVi);
    badgesGroup.appendChild(matchedBadge);

    topBar.appendChild(badgesGroup);

    const indexTag = doc.createElement("span");
    indexTag.className = "matched-pill";
    indexTag.textContent = "#" + String(index + 1);
    topBar.appendChild(indexTag);

    item.appendChild(topBar);

    const sourceHeading = doc.createElement("h3");
    sourceHeading.className = "finding-source-title";
    sourceHeading.textContent = finding.sourceName;
    item.appendChild(sourceHeading);

    const reasonPara = doc.createElement("p");
    reasonPara.className = "finding-reason";
    appendBilingualText(doc, reasonPara, finding.reasonEn, finding.reasonVi);
    item.appendChild(reasonPara);

    const linkRow = doc.createElement("div");
    linkRow.className = "finding-link-row";

    const safeHref = verdict ? verdict.sanitizeHttpsUrl(finding.url) : null;
    if (safeHref) {
      const link = doc.createElement("a");
      link.className = "finding-link";
      link.setAttribute("href", safeHref);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
      link.textContent = safeHref;
      linkRow.appendChild(link);
    }

    item.appendChild(linkRow);
    return item;
  }

  function sanitizeManualSearchUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl).trim());
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
        return null;
      }
      if (parsed.port && parsed.port !== "443") {
        return null;
      }
      const allowedHosts = new Set([
        "www.scribd.com",
        "www.google.com",
        "search.yahoo.com",
        "www.bing.com",
        "duckduckgo.com"
      ]);
      if (!allowedHosts.has(parsed.hostname.toLowerCase())) {
        return null;
      }
      return parsed.href;
    } catch {
      return null;
    }
  }

  /**
   * Populates safe manual verification links (`rel="noopener noreferrer" target="_blank"`).
   * Zero requests are sent until the user explicitly clicks a named provider link.
   */
  function renderManualVerificationLinks(doc, containerEl, studentId, studentName) {
    clearElementChildren(containerEl);

    const combinedQuery = encodeURIComponent('"' + studentId + '" "' + studentName + '"');
    const idOnlyQuery = encodeURIComponent('"' + studentId + '"');

    const manualTargets = [
      {
        provider: "scribd.com",
        labelEn: "Open Scribd (ID + Name)",
        labelVi: "Mở Scribd (MSSV + Họ tên)",
        url: "https://www.scribd.com/search?query=" + combinedQuery
      },
      {
        provider: "google.com",
        labelEn: "Open Google (ID + Name)",
        labelVi: "Mở Google (MSSV + Họ tên)",
        url: "https://www.google.com/search?q=" + combinedQuery
      },
      {
        provider: "search.yahoo.com",
        labelEn: "Open Yahoo Search (ID + Name)",
        labelVi: "Mở Yahoo Search (MSSV + Họ tên)",
        url: "https://search.yahoo.com/search?p=" + combinedQuery
      },
      {
        provider: "bing.com",
        labelEn: "Open Bing (Exact 10-Digit ID)",
        labelVi: "Mở Bing (Mã số sinh viên)",
        url: "https://www.bing.com/search?q=" + idOnlyQuery
      },
      {
        provider: "duckduckgo.com",
        labelEn: "Open DuckDuckGo (ID + Name)",
        labelVi: "Mở DuckDuckGo (MSSV + Họ tên)",
        url: "https://duckduckgo.com/?q=" + combinedQuery
      }
    ];

    for (const target of manualTargets) {
      const safeUrl = sanitizeManualSearchUrl(target.url);
      if (!safeUrl) continue;
      const anchor = doc.createElement("a");
      anchor.className = "btn btn-secondary manual-link-btn";
      anchor.setAttribute("href", safeUrl);
      anchor.setAttribute("target", "_blank");
      anchor.setAttribute("rel", "noopener noreferrer");
      appendBilingualText(doc, anchor, target.labelEn, target.labelVi);
      containerEl.appendChild(anchor);
    }
  }

  /**
   * Applies the active language (`"en"` or `"vi"`) across `[data-i18n]`, `[data-aria-en]`, `<title>`, and toggle buttons.
   * Stores zero state in browser storage.
   */
  function applyUiLanguage(doc, targetLang) {
    const lang = targetLang === "vi" ? "vi" : "en";
    currentUiLang = lang;

    if (doc.documentElement) {
      doc.documentElement.setAttribute("lang", lang);
      doc.documentElement.setAttribute("data-lang", lang);
      const titleAttr = doc.documentElement.getAttribute(lang === "vi" ? "data-title-vi" : "data-title-en");
      if (titleAttr) {
        doc.title = titleAttr;
      }
    }

    const i18nNodes = doc.querySelectorAll("[data-i18n]");
    for (const node of i18nNodes) {
      node.hidden = node.getAttribute("data-i18n") !== lang;
    }

    const ariaNodes = doc.querySelectorAll("[data-aria-en][data-aria-vi]");
    for (const el of ariaNodes) {
      const label = el.getAttribute(lang === "vi" ? "data-aria-vi" : "data-aria-en");
      if (label) {
        el.setAttribute("aria-label", label);
      }
    }

    const langButtons = doc.querySelectorAll("[data-set-lang]");
    for (const btn of langButtons) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-set-lang") === lang ? "true" : "false");
    }

    syncMotionToggleDom(doc);
  }

  function syncMotionToggleDom(doc, explicitPaused) {
    if (!doc || typeof doc.getElementById !== "function") return;
    const motionBtn = doc.getElementById("motion-toggle-btn");
    if (!motionBtn) return;
    const isPaused =
      typeof explicitPaused === "boolean"
        ? explicitPaused
        : Boolean(fluidController && fluidController.isPaused());
    motionBtn.setAttribute("aria-pressed", isPaused ? "true" : "false");
    motionBtn.setAttribute("data-motion-state", isPaused ? "paused" : "playing");
    const labelAttr =
      currentUiLang === "vi"
        ? isPaused
          ? "data-aria-paused-vi"
          : "data-aria-playing-vi"
        : isPaused
          ? "data-aria-paused-en"
          : "data-aria-playing-en";
    const resolvedLabel = motionBtn.getAttribute(labelAttr);
    if (resolvedLabel) {
      motionBtn.setAttribute("aria-label", resolvedLabel);
      motionBtn.setAttribute("title", resolvedLabel);
    }
    const pauseIcon = motionBtn.querySelector("[data-motion-icon='pause']");
    const playIcon = motionBtn.querySelector("[data-motion-icon='play']");
    if (pauseIcon && typeof pauseIcon.toggleAttribute === "function") {
      pauseIcon.toggleAttribute("hidden", isPaused);
    }
    if (playIcon && typeof playIcon.toggleAttribute === "function") {
      playIcon.toggleAttribute("hidden", !isPaused);
    }
  }

  function formatTrackBadgeStatus(stats) {
    if (!stats) return { state: "skipped", en: "Skipped", vi: "Bỏ qua" };
    if (stats.results > 0) {
      return { state: "ok", en: "Responded (candidates found)", vi: "Đã phản hồi (có ứng viên)" };
    }
    if (stats.empty > 0 && stats.blocked === 0 && stats.unrecognized === 0 && stats.failed === 0) {
      return { state: "ok", en: "Checked (0 results)", vi: "Đã kiểm tra (0 kết quả)" };
    }
    if (stats.empty > 0) {
      return { state: "partial", en: "Partial (some queries blocked/failed)", vi: "Một phần (có truy vấn bị chặn/lỗi)" };
    }
    if (stats.blocked > 0) {
      return { state: "blocked", en: "Blocked / Rate-limited", vi: "Bị chặn / Giới hạn tần suất" };
    }
    if (stats.unrecognized > 0) {
      return { state: "blocked", en: "Unrecognized response", vi: "Phản hồi không nhận diện được" };
    }
    if (stats.failed > 0) {
      return { state: "blocked", en: "Failed / Timed out", vi: "Lỗi kết nối / Hết thời gian" };
    }
    return { state: "skipped", en: "Not run", vi: "Chưa chạy" };
  }

  function initBrowserDom() {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const langButtons = document.querySelectorAll("[data-set-lang]");
    for (const btn of langButtons) {
      btn.addEventListener("click", () => {
        applyUiLanguage(document, btn.getAttribute("data-set-lang"));
      });
    }

    const fluidCanvas = document.getElementById("fluid-canvas");
    const motionToggleBtn = document.getElementById("motion-toggle-btn");
    if (fluidCanvas && fluidBackdrop && typeof fluidBackdrop.mountFluidBackdrop === "function") {
      fluidController = fluidBackdrop.mountFluidBackdrop(fluidCanvas, {
        onStateChange: (state) => {
          syncMotionToggleDom(document, state ? state.paused : undefined);
        }
      });
    }
    if (motionToggleBtn) {
      motionToggleBtn.addEventListener("click", () => {
        if (fluidController) {
          fluidController.togglePaused();
          syncMotionToggleDom(document);
        }
      });
    }

    applyUiLanguage(document, currentUiLang);

    const form = document.getElementById("exposure-form");
    const idInput = document.getElementById("student-id");
    const idCounter = document.getElementById("student-id-counter");
    const nameInput = document.getElementById("student-name");
    const proxyConsentInput = document.getElementById("proxy-consent");
    const idError = document.getElementById("student-id-error");
    const nameError = document.getElementById("student-name-error");
    const consentError = document.getElementById("proxy-consent-error");
    const errorSummary = document.getElementById("form-error-summary");
    const errorSummaryList = document.getElementById("form-error-summary-list");
    const generalNotice = document.getElementById("form-general-error");

    const submitBtn = document.getElementById("submit-btn");
    const manualOnlyBtn = document.getElementById("manual-only-btn");
    const cancelBtn = document.getElementById("cancel-btn");
    const resetBtn = document.getElementById("reset-btn");

    const statusSection = document.getElementById("status-section");
    const loadingPanel = document.getElementById("loading-panel");
    const loadingStep = document.getElementById("loading-step");

    const resultsSection = document.getElementById("results-section");
    const resultsSummary = document.getElementById("results-summary");
    const trackCoverageBar = document.getElementById("track-coverage-bar");
    const findingsContainer = document.getElementById("findings-container");
    const emptyStatePanel = document.getElementById("empty-state-panel");
    const degradedPanel = document.getElementById("degraded-panel");
    const degradedHeadingEl = document.getElementById("degraded-heading");
    const degradedMessageEl = document.getElementById("degraded-message");
    const manualLinksList = document.getElementById("manual-links-list");
    const frameWarning = document.getElementById("frame-warning");

    // CWE-1021 Clickjacking Defense-in-Depth (documented as JS-only layer; GitHub Pages omits frame-ancestors header)
    try {
      if (window.top !== window.self) {
        if (frameWarning) frameWarning.hidden = false;
        if (submitBtn) submitBtn.disabled = true;
        if (manualOnlyBtn) manualOnlyBtn.disabled = true;
        if (idInput) idInput.disabled = true;
        if (nameInput) nameInput.disabled = true;
        if (proxyConsentInput) proxyConsentInput.disabled = true;
        try {
          window.top.location = window.self.location.href;
        } catch {
          // Cross-origin frame prevents navigation; controls remain disabled
        }
        return;
      }
    } catch {
      if (frameWarning) frameWarning.hidden = false;
      if (submitBtn) submitBtn.disabled = true;
      if (manualOnlyBtn) manualOnlyBtn.disabled = true;
      return;
    }

    if (!form || !idInput || !nameInput || !validation || !verdict || !search) {
      return;
    }

    let activeAbortController = null;
    let activeSearchRunId = 0;
    let lastSearchTimestamp = 0;

    function updateDigitCounter() {
      if (!idCounter) return;
      const digitsOnly = String(idInput.value || "")
        .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
        .replace(/\D/g, "");
      idCounter.textContent = String(digitsOnly.length) + "/10";
    }

    function setFieldError(inputEl, errorEl, errorEn, errorVi) {
      if (!inputEl || !errorEl) return;
      clearElementChildren(errorEl);
      if (errorEn || errorVi) {
        inputEl.setAttribute("aria-invalid", "true");
        appendBilingualText(document, errorEl, errorEn, errorVi || errorEn);
        errorEl.hidden = false;
      } else {
        inputEl.removeAttribute("aria-invalid");
        errorEl.hidden = true;
      }
    }

    function clearErrorSummary() {
      if (errorSummary) errorSummary.hidden = true;
      clearElementChildren(errorSummaryList);
    }

    function showErrorSummary(items) {
      if (!errorSummary || !errorSummaryList) return;
      clearElementChildren(errorSummaryList);
      if (!items || items.length === 0) {
        errorSummary.hidden = true;
        return;
      }
      for (const item of items) {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.className = "error-summary-link";
        a.setAttribute("href", "#" + item.fieldId);
        appendBilingualText(document, a, item.errorEn, item.errorVi);
        a.addEventListener("click", (e) => {
          e.preventDefault();
          const target = document.getElementById(item.fieldId);
          if (target) target.focus();
        });
        li.appendChild(a);
        errorSummaryList.appendChild(li);
      }
      errorSummary.hidden = false;
      errorSummary.focus();
    }

    function setGeneralNotice(msgEn, msgVi) {
      if (!generalNotice) return;
      clearElementChildren(generalNotice);
      if (msgEn || msgVi) {
        appendBilingualText(document, generalNotice, msgEn, msgVi || msgEn);
        generalNotice.hidden = false;
      } else {
        generalNotice.hidden = true;
      }
    }

    function setLoadingState(isLoading, stepMsgObj) {
      if (statusSection && loadingPanel) {
        statusSection.hidden = !isLoading;
        loadingPanel.hidden = !isLoading;
      }
      if (loadingStep) {
        clearElementChildren(loadingStep);
        if (stepMsgObj && (stepMsgObj.en || stepMsgObj.vi)) {
          appendBilingualText(document, loadingStep, stepMsgObj.en, stepMsgObj.vi);
        }
      }
      if (submitBtn) submitBtn.disabled = isLoading;
      if (manualOnlyBtn) manualOnlyBtn.disabled = isLoading;
      if (cancelBtn) cancelBtn.hidden = !isLoading;
    }

    function renderTrackCoverage(outcome) {
      if (!trackCoverageBar) return;
      clearElementChildren(trackCoverageBar);
      if (!outcome || !outcome.trackStats) {
        trackCoverageBar.hidden = true;
        return;
      }

      const items = [
        {
          nameEn: "Scribd Index",
          nameVi: "Chỉ mục Scribd",
          status: formatTrackBadgeStatus(outcome.trackStats.scribd)
        },
        {
          nameEn: "Web Search (Yahoo)",
          nameVi: "Tìm kiếm Web (Yahoo)",
          status: formatTrackBadgeStatus(outcome.trackStats.web)
        }
      ];

      if (outcome.trackStats.deepVerify && outcome.trackStats.deepVerify.attempted > 0) {
        const dv = outcome.trackStats.deepVerify;
        items.push({
          nameEn: "Document Inspection",
          nameVi: "Kiểm tra tài liệu",
          status:
            dv.succeeded === dv.attempted
              ? { state: "ok", en: dv.succeeded + "/" + dv.attempted + " read", vi: dv.succeeded + "/" + dv.attempted + " đã đọc" }
              : { state: "partial", en: dv.succeeded + "/" + dv.attempted + " read", vi: dv.succeeded + "/" + dv.attempted + " đã đọc" }
        });
      }

      for (const entry of items) {
        const chip = document.createElement("div");
        chip.className = "coverage-chip coverage-chip-" + entry.status.state;
        const label = document.createElement("span");
        label.className = "coverage-label";
        appendBilingualText(document, label, entry.nameEn + ": ", entry.nameVi + ": ");
        const val = document.createElement("span");
        val.className = "coverage-value";
        appendBilingualText(document, val, entry.status.en, entry.status.vi);
        chip.appendChild(label);
        chip.appendChild(val);
        trackCoverageBar.appendChild(chip);
      }
      trackCoverageBar.hidden = false;
    }

    function renderFindingsToDom(findings, outcome) {
      const potentialCount = findings.filter((f) => f.verdict === "POTENTIAL_MATCH").length;
      const idOnlyCount = findings.filter((f) => f.verdict === "ID_ONLY").length;
      const nameOnlyCount = findings.filter((f) => f.verdict === "NAME_ONLY").length;

      clearElementChildren(resultsSummary);
      clearElementChildren(findingsContainer);

      if (findings.length > 0) {
        if (resultsSummary) {
          appendBilingualText(
            document,
            resultsSummary,
            "Found " +
              String(findings.length) +
              " public source(s): " +
              String(potentialCount) +
              " potential match(es), " +
              String(idOnlyCount) +
              " ID-only match(es), " +
              String(nameOnlyCount) +
              " name-only match(es). Raw document excerpts are omitted to protect third-party privacy.",
            "Tìm thấy " +
              String(findings.length) +
              " nguồn công khai: " +
              String(potentialCount) +
              " nguồn có thể khớp, " +
              String(idOnlyCount) +
              " nguồn chỉ khớp MSSV, " +
              String(nameOnlyCount) +
              " nguồn chỉ khớp họ tên. Đoạn trích thô đã được ẩn để bảo vệ quyền riêng tư của bên thứ ba."
          );
        }
        for (let i = 0; i < findings.length; i += 1) {
          findingsContainer.appendChild(createFindingRowElement(document, findings[i], i));
        }
      } else if (resultsSummary) {
        if (outcome && outcome.completeSuccess) {
          appendBilingualText(
            document,
            resultsSummary,
            "0 matching public exposures found across the checked indices. Remember: absence of results does not prove your data is not exposed.",
            "0 kết quả khớp trên các chỉ mục vừa kiểm tra. Lưu ý: việc không tìm thấy kết quả không chứng minh rằng dữ liệu của bạn chưa từng bị lộ."
          );
        } else {
          appendBilingualText(
            document,
            resultsSummary,
            "Automated check did not complete cleanly (some gateways or targets were blocked, unrecognized, or failed). This is NOT a verified clean check — use the direct manual search links below.",
            "Quá trình kiểm tra tự động chưa hoàn tất trọn vẹn (một số cổng hoặc nguồn tìm kiếm bị chặn, lỗi hoặc trả về trang không nhận diện được). Đây KHÔNG phải kết quả xác nhận an toàn — hãy dùng các liên kết kiểm tra thủ công bên dưới."
          );
        }
      }

      if (emptyStatePanel) {
        emptyStatePanel.hidden = !shouldShowEmptyStatePanel(findings, outcome);
      }
    }

    function validateAllFields(requireConsent) {
      clearErrorSummary();
      setFieldError(idInput, idError, "", "");
      setFieldError(nameInput, nameError, "", "");
      if (proxyConsentInput && consentError) {
        setFieldError(proxyConsentInput, consentError, "", "");
      }
      setGeneralNotice("", "");

      const v = validation.validateInputs(idInput.value, nameInput.value);
      const summaryErrors = [];

      if (!v.idCheck.valid) {
        setFieldError(idInput, idError, v.idCheck.errorEn, v.idCheck.errorVi);
        summaryErrors.push({
          fieldId: "student-id",
          errorEn: v.idCheck.errorEn,
          errorVi: v.idCheck.errorVi
        });
      }
      if (!v.nameCheck.valid) {
        setFieldError(nameInput, nameError, v.nameCheck.errorEn, v.nameCheck.errorVi);
        summaryErrors.push({
          fieldId: "student-name",
          errorEn: v.nameCheck.errorEn,
          errorVi: v.nameCheck.errorVi
        });
      }
      if (requireConsent && proxyConsentInput && !proxyConsentInput.checked) {
        const errEn =
          "Please confirm the external-gateway disclosure before running an automated check, or use \"Prepare Manual Search Links (Zero Gateways)\".";
        const errVi =
          "Vui lòng xác nhận đã hiểu việc gửi truy vấn qua các cổng công cộng trước khi chạy kiểm tra tự động, hoặc chọn \"Tạo Liên kết Tự kiểm tra (Không qua Proxy)\".";
        setFieldError(proxyConsentInput, consentError, errEn, errVi);
        summaryErrors.push({
          fieldId: "proxy-consent",
          errorEn: errEn,
          errorVi: errVi
        });
      }

      if (summaryErrors.length > 0) {
        showErrorSummary(summaryErrors);
        return null;
      }
      return v;
    }

    idInput.addEventListener("input", () => {
      updateDigitCounter();
      setFieldError(idInput, idError, "", "");
      setGeneralNotice("", "");
    });

    idInput.addEventListener("blur", () => {
      if (!idInput.value.trim()) return;
      const check = validation.validateStudentId(idInput.value);
      if (check.valid) {
        idInput.value = check.value;
        updateDigitCounter();
      } else {
        setFieldError(idInput, idError, check.errorEn, check.errorVi);
      }
    });

    nameInput.addEventListener("input", () => {
      setFieldError(nameInput, nameError, "", "");
      setGeneralNotice("", "");
    });

    nameInput.addEventListener("blur", () => {
      if (!nameInput.value.trim()) return;
      const check = validation.validateStudentName(nameInput.value);
      if (!check.valid) {
        setFieldError(nameInput, nameError, check.errorEn, check.errorVi);
      }
    });

    if (proxyConsentInput) {
      proxyConsentInput.addEventListener("change", () => {
        setFieldError(proxyConsentInput, consentError, "", "");
      });
    }

    function showDegradedPanel(headingEn, headingVi, msgEn, msgVi, validId, validName) {
      if (!degradedPanel || !manualLinksList) return;
      if (degradedHeadingEl) {
        clearElementChildren(degradedHeadingEl);
        appendBilingualText(document, degradedHeadingEl, headingEn, headingVi);
      }
      if (degradedMessageEl) {
        clearElementChildren(degradedMessageEl);
        appendBilingualText(document, degradedMessageEl, msgEn, msgVi);
      }
      degradedPanel.hidden = false;
      renderManualVerificationLinks(document, manualLinksList, validId, validName);
    }

    if (manualOnlyBtn) {
      manualOnlyBtn.addEventListener("click", () => {
        const validInputs = validateAllFields(false);
        if (!validInputs) return;

        if (activeAbortController) {
          activeAbortController.abort();
          activeAbortController = null;
        }
        activeSearchRunId += 1;
        setLoadingState(false, null);

        const validId = validInputs.idCheck.value;
        const validName = validInputs.nameCheck.value;

        if (resultsSection) resultsSection.hidden = false;
        if (trackCoverageBar) trackCoverageBar.hidden = true;
        clearElementChildren(findingsContainer);
        if (emptyStatePanel) emptyStatePanel.hidden = true;
        clearElementChildren(resultsSummary);

        if (resultsSummary) {
          appendBilingualText(
            document,
            resultsSummary,
            "Zero automated gateway requests were sent. Direct manual search links have been prepared locally in your browser below.",
            "Không có yêu cầu tự động nào được gửi qua cổng proxy. Các liên kết tìm kiếm trực tiếp đã được tạo ngay trên trình duyệt của bạn bên dưới."
          );
        }

        showDegradedPanel(
          "User-Initiated Manual Search Links (No Proxy Gateways Used)",
          "Liên kết Tự kiểm tra Thủ công (Không qua Cổng Proxy)",
          "Nothing was transmitted yet. Clicking any link below opens that external provider in a new tab and sends your search query directly to that named provider under its own privacy policy.",
          "Chưa có dữ liệu nào được truyền đi. Khi bạn bấm vào một liên kết bên dưới, trình duyệt sẽ mở trang của nhà cung cấp tương ứng và gửi truy vấn trực tiếp tới dịch vụ đó theo chính sách riêng tư của họ.",
          validId,
          validName
        );
      });
    }

    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => {
        activeSearchRunId += 1;
        if (activeAbortController) {
          activeAbortController.abort();
          activeAbortController = null;
        }
        setLoadingState(false, null);
        setGeneralNotice(
          "Search cancelled by user.",
          "Đã hủy lượt tìm kiếm theo yêu cầu người dùng."
        );
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        activeSearchRunId += 1;
        if (activeAbortController) {
          activeAbortController.abort();
          activeAbortController = null;
        }
        clearErrorSummary();
        setFieldError(idInput, idError, "", "");
        setFieldError(nameInput, nameError, "", "");
        if (proxyConsentInput && consentError) {
          setFieldError(proxyConsentInput, consentError, "", "");
        }
        setGeneralNotice("", "");
        setLoadingState(false, null);
        if (resultsSection) resultsSection.hidden = true;
        if (trackCoverageBar) trackCoverageBar.hidden = true;
        clearElementChildren(findingsContainer);
        if (emptyStatePanel) emptyStatePanel.hidden = true;
        if (degradedPanel) degradedPanel.hidden = true;
        setTimeout(updateDigitCounter, 0);
      });
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const validInputs = validateAllFields(true);
      if (!validInputs) {
        return;
      }

      const now = Date.now();
      if (now - lastSearchTimestamp < COOLDOWN_MS) {
        setGeneralNotice(
          "Please wait a moment before starting another check to avoid rate-limiting public gateways.",
          "Vui lòng đợi vài giây trước khi thực hiện lượt kiểm tra tiếp theo."
        );
        return;
      }
      lastSearchTimestamp = now;

      if (activeAbortController) {
        activeAbortController.abort();
      }
      activeAbortController = new AbortController();
      activeSearchRunId += 1;
      const thisRunId = activeSearchRunId;

      const validId = validInputs.idCheck.value;
      const validName = validInputs.nameCheck.value;

      if (resultsSection) resultsSection.hidden = true;
      if (trackCoverageBar) trackCoverageBar.hidden = true;
      clearElementChildren(findingsContainer);
      if (emptyStatePanel) emptyStatePanel.hidden = true;
      if (degradedPanel) degradedPanel.hidden = true;

      setLoadingState(true, {
        en: "Sending read-only search queries via public HTTPS gateways…",
        vi: "Đang gửi truy vấn chỉ đọc qua các cổng HTTPS công cộng…"
      });

      try {
        const result = await search.runExposureSearch(validId, validName, {
          signal: activeAbortController.signal,
          onProgress: (msgObj) => {
            if (thisRunId !== activeSearchRunId || !loadingStep) {
              return;
            }
            clearElementChildren(loadingStep);
            if (msgObj && typeof msgObj === "object") {
              appendBilingualText(document, loadingStep, msgObj.en, msgObj.vi);
            }
          },
          onPartialFindings: (partialFindings) => {
            if (thisRunId !== activeSearchRunId) {
              return;
            }
            if (partialFindings && partialFindings.length > 0) {
              if (resultsSection) resultsSection.hidden = false;
              renderFindingsToDom(partialFindings, { completeSuccess: false });
            }
          }
        });

        if (thisRunId !== activeSearchRunId) {
          return;
        }

        setLoadingState(false, null);
        if (resultsSection) resultsSection.hidden = false;

        const findings = result.findings || [];
        renderTrackCoverage(result);
        renderFindingsToDom(findings, result);

        const needsManualFallback =
          !result.completeSuccess || result.anyBlocked || result.anyUnrecognized || result.anyFailed;
        if (needsManualFallback) {
          showDegradedPanel(
            result.anyRecognizedSearch
              ? "Partial Automated Coverage — Manual Verification Recommended"
              : "Public Gateways Blocked, Unrecognized, or Unavailable",
            result.anyRecognizedSearch
              ? "Kết quả Tự động Chưa Đầy đủ — Khuyến nghị Kiểm tra Thủ công"
              : "Cổng Truy vấn Công cộng Bị chặn hoặc Không khả dụng",
            "One or more automated gateways or search targets returned a block/challenge page, timed out, or could not be parsed. Remember: absence of results does not prove your data is not exposed. Clicking any link below sends the query directly to that named provider:",
            "Một hoặc nhiều cổng/nguồn tìm kiếm trả về trang chặn (CAPTCHA), hết thời gian chờ hoặc không thể phân tích. Lưu ý: việc không tìm thấy kết quả không chứng minh rằng dữ liệu của bạn chưa từng bị lộ. Khi bấm vào liên kết dưới đây, truy vấn sẽ được gửi trực tiếp tới nhà cung cấp tương ứng:",
            validId,
            validName
          );
        }
      } catch (err) {
        if ((err && err.name === "AbortError") || thisRunId !== activeSearchRunId) {
          return;
        }
        setLoadingState(false, null);
        if (resultsSection) resultsSection.hidden = false;
        clearElementChildren(resultsSummary);
        if (resultsSummary) {
          appendBilingualText(
            document,
            resultsSummary,
            "Automated gateways encountered a network error. This is NOT a verified clean check — use the manual search links below.",
            "Cổng truy vấn tự động gặp sự cố kết nối. Đây KHÔNG phải kết quả xác nhận an toàn — vui lòng tự kiểm tra qua các liên kết bên dưới."
          );
        }
        if (emptyStatePanel) {
          emptyStatePanel.hidden = true;
        }
        showDegradedPanel(
          "Public Gateways Blocked, Unrecognized, or Unavailable",
          "Cổng Truy vấn Công cộng Bị chặn hoặc Không khả dụng",
          "Automated gateways encountered a network error. Remember: absence of results does not prove your data is not exposed. Clicking any link below sends the query directly to that named provider:",
          "Cổng truy vấn tự động gặp sự cố kết nối. Lưu ý: việc không tìm thấy kết quả không chứng minh rằng dữ liệu của bạn chưa từng bị lộ. Khi bấm vào liên kết dưới đây, truy vấn sẽ được gửi trực tiếp tới nhà cung cấp tương ứng:",
          validId,
          validName
        );
      } finally {
        if (thisRunId === activeSearchRunId) {
          activeAbortController = null;
        }
      }
    });

    updateDigitCounter();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initBrowserDom);
    } else {
      initBrowserDom();
    }
  }

  const exportedApi = Object.assign(
    {},
    validation || {},
    verdict || {},
    search || {},
    fluidBackdrop || {},
    {
      shouldShowEmptyStatePanel: shouldShowEmptyStatePanel,
      renderManualVerificationLinks: renderManualVerificationLinks,
      createFindingRowElement: createFindingRowElement,
      applyUiLanguage: applyUiLanguage
    }
  );

  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportedApi;
  } else if (rootScope) {
    rootScope.OUExposureSelfCheck = exportedApi;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
