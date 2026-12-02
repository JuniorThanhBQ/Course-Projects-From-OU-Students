/**
 * Input validation, Vietnamese diacritic normalization, and record-proximity matching.
 * Pure Vanilla ES2022. Zero external runtime dependencies.
 */

(function initValidationModule(rootScope) {
  "use strict";

  const MAX_PAYLOAD_CHARS = 524288; // 512 KB cap to prevent ReDoS / memory exhaustion (CWE-1333)
  const STUDENT_ID_REGEX = /^\d{10}$/;
  const STUDENT_NAME_HAS_LETTER_REGEX = /\p{L}/u;
  const STUDENT_NAME_ALLOWLIST_REGEX = /^[\p{L}\p{M}\s'.\-]+$/u;
  const PROXIMITY_WINDOW_CHARS = 240;

  /**
   * Normalizes Vietnamese and Latin strings:
   * Unicode NFC -> NFD, strips combining marks [\u0300-\u036f], maps đ/Đ -> d,
   * lowercases, replaces non-alphanumeric with single space, and trims.
   */
  function normalizeText(input) {
    if (input === null || input === undefined) {
      return "";
    }
    return String(input)
      .slice(0, MAX_PAYLOAD_CHARS)
      .normalize("NFC")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[đĐ]/g, "d")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Collapses space-separated single-character glyph sequences produced by Scribd/PDF table extraction.
   */
  function collapseSpacedGlyphs(normalizedStr) {
    if (!normalizedStr) {
      return "";
    }
    return normalizedStr
      .replace(/\b(\d)(?:\s+(\d)){3,}\b/g, (m) => m.replace(/\s+/g, ""))
      .replace(/\b([a-z])(?:\s+([a-z])){2,}\b/g, (m) => m.replace(/\s+/g, ""));
  }

  /**
   * Escapes RegExp special characters safely in linear time.
   */
  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /**
   * Validates the 10-digit Student ID (`^\d{10}$`), normalizing full-width Unicode digits (０–９) to ASCII.
   */
  function validateStudentId(rawId) {
    const trimmed =
      rawId === null || rawId === undefined
        ? ""
        : String(rawId)
            .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
            .trim();
    if (!trimmed) {
      return {
        valid: false,
        value: "",
        errorEn: "Please enter your 10-digit Student ID.",
        errorVi: "Vui lòng nhập Mã số sinh viên gồm đúng 10 chữ số."
      };
    }
    if (!STUDENT_ID_REGEX.test(trimmed)) {
      return {
        valid: false,
        value: "",
        errorEn: "Student ID must be an exact 10-digit number (digits 0–9 only, no letters or spaces).",
        errorVi: "Mã số sinh viên phải gồm đúng 10 chữ số tự nhiên (0–9, không chứa chữ cái hoặc khoảng trắng)."
      };
    }
    return {
      valid: true,
      value: trimmed,
      errorEn: "",
      errorVi: ""
    };
  }

  /**
   * Validates the Student Name (2..80 NFC chars, Unicode letters + spaces/apostrophes/hyphens/periods).
   */
  function validateStudentName(rawName) {
    const collapsed =
      rawName === null || rawName === undefined
        ? ""
        : String(rawName).normalize("NFC").replace(/\s+/g, " ").trim();

    if (!collapsed) {
      return {
        valid: false,
        value: "",
        normalized: "",
        errorEn: "Please enter your full student name.",
        errorVi: "Vui lòng nhập họ và tên sinh viên của bạn."
      };
    }
    if (collapsed.length < 2 || collapsed.length > 80) {
      return {
        valid: false,
        value: "",
        normalized: "",
        errorEn: "Student name must be between 2 and 80 characters.",
        errorVi: "Họ và tên sinh viên phải có độ dài từ 2 đến 80 ký tự."
      };
    }
    if (!STUDENT_NAME_HAS_LETTER_REGEX.test(collapsed) || !STUDENT_NAME_ALLOWLIST_REGEX.test(collapsed)) {
      return {
        valid: false,
        value: "",
        normalized: "",
        errorEn: "Student name may only contain letters, spaces, hyphens, periods, or apostrophes (no numbers or HTML tags).",
        errorVi: "Họ và tên chỉ được chứa chữ cái, khoảng trắng, dấu gạch nối hoặc dấu nháy (không chứa chữ số hay thẻ HTML)."
      };
    }
    const normalized = normalizeText(collapsed);
    if (normalized.length < 2) {
      return {
        valid: false,
        value: "",
        normalized: "",
        errorEn: "Student name must contain at least 2 valid alphabetical characters.",
        errorVi: "Họ và tên phải có ít nhất 2 chữ cái hợp lệ."
      };
    }
    return {
      valid: true,
      value: collapsed,
      normalized: normalized,
      errorEn: "",
      errorVi: ""
    };
  }

  /**
   * Combined input validator helper.
   */
  function validateInputs(rawId, rawName) {
    const idCheck = validateStudentId(rawId);
    const nameCheck = validateStudentName(rawName);
    return {
      valid: idCheck.valid && nameCheck.valid,
      idCheck: idCheck,
      nameCheck: nameCheck
    };
  }

  function buildSpacedIdRegex(studentId, flags) {
    const spacedIdPattern = studentId
      .split("")
      .map((d) => escapeRegExp(d))
      .join("[ \\t]+");
    return new RegExp("(^|\\D)" + spacedIdPattern + "(\\D|$)", flags || "");
  }

  /**
   * Checks whether `rawText` contains the exact 10-digit Student ID bounded by non-digits
   * or space-separated single-digit PDF table glyphs.
   */
  function containsExactStudentId(rawText, studentId) {
    if (!rawText || !STUDENT_ID_REGEX.test(studentId)) {
      return false;
    }
    const boundedText = String(rawText).slice(0, MAX_PAYLOAD_CHARS);
    const idPattern = new RegExp("(^|\\D)" + escapeRegExp(studentId) + "(\\D|$)");
    if (idPattern.test(boundedText)) {
      return true;
    }
    return buildSpacedIdRegex(studentId).test(boundedText);
  }

  function hasBoundedPhrase(haystack, phrase) {
    return new RegExp("(^|\\s)" + escapeRegExp(phrase) + "(\\s|$)").test(haystack);
  }

  /**
   * Expands [rawStart, rawEnd] to full whitespace boundaries inside a space-normalized haystack.
   */
  function sliceOnWordBoundaries(normalizedHaystack, rawStart, rawEnd) {
    let left = Math.max(0, rawStart);
    while (left > 0 && normalizedHaystack[left - 1] !== " ") {
      left -= 1;
    }
    let right = Math.min(normalizedHaystack.length, rawEnd);
    while (right < normalizedHaystack.length && normalizedHaystack[right] !== " ") {
      right += 1;
    }
    return normalizedHaystack.slice(left, right);
  }

  function singleCharTokensValid(windowSlice, tokens) {
    for (let idx = 0; idx < tokens.length; idx += 1) {
      if (tokens[idx].length !== 1) {
        continue;
      }
      const matchesPrev =
        idx > 0 && hasBoundedPhrase(windowSlice, tokens[idx - 1] + " " + tokens[idx]);
      const matchesNext =
        idx < tokens.length - 1 &&
        hasBoundedPhrase(windowSlice, tokens[idx] + " " + tokens[idx + 1]);
      const matchesReorderedGivenFirst =
        idx === tokens.length - 1 &&
        hasBoundedPhrase(windowSlice, tokens[idx] + " " + tokens.slice(0, idx).join(" "));
      if (!matchesPrev && !matchesNext && !matchesReorderedGivenFirst) {
        return false;
      }
    }
    return true;
  }

  /**
   * Checks whether `rawText` contains the normalized Vietnamese student name.
   */
  function containsNormalizedStudentName(rawText, rawOrNormalizedName) {
    if (!rawText || !rawOrNormalizedName) {
      return false;
    }
    const normalizedTarget = normalizeText(rawOrNormalizedName);
    if (normalizedTarget.length < 2) {
      return false;
    }
    const normalizedHaystack = normalizeText(rawText);
    if (!normalizedHaystack) {
      return false;
    }

    if (hasBoundedPhrase(normalizedHaystack, normalizedTarget)) {
      return true;
    }

    const tokens = normalizedTarget.split(" ").filter(Boolean);
    if (tokens.length >= 2 && tokens.every((tk) => hasBoundedPhrase(normalizedHaystack, tk))) {
      const firstTokenRegex = new RegExp("(^|\\s)" + escapeRegExp(tokens[0]) + "(?=\\s|$)", "g");
      let tokenMatch;
      while ((tokenMatch = firstTokenRegex.exec(normalizedHaystack)) !== null) {
        const tokenStart = tokenMatch.index + (tokenMatch[1] ? tokenMatch[1].length : 0);
        const windowSlice = sliceOnWordBoundaries(
          normalizedHaystack,
          tokenStart - 35,
          tokenStart + normalizedTarget.length + 40
        );
        if (tokens.every((tk) => hasBoundedPhrase(windowSlice, tk)) && singleCharTokensValid(windowSlice, tokens)) {
          return true;
        }
      }
    }

    if (tokens.length >= 2 || normalizedTarget.length >= 4) {
      const spacedGlyphPattern = normalizedTarget
        .replace(/\s+/g, "")
        .split("")
        .map((ch) => escapeRegExp(ch))
        .join("\\s+");
      const glyphRegex = new RegExp("(^|\\s)" + spacedGlyphPattern + "(\\s|$)");
      if (glyphRegex.test(normalizedHaystack)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Checks whether a window has a different 10-digit ID strictly separating the matched ID and name.
   */
  function hasInterveningDifferentId(segmentText, studentId) {
    const otherIdRegex = /(?:^|\D)(\d{10})(?=\D|$)/g;
    let m;
    while ((m = otherIdRegex.exec(segmentText)) !== null) {
      if (m[1] !== studentId) {
        return true;
      }
    }
    return false;
  }

  /**
   * Returns `{ start, end }` of the matched student name inside `normalizedSegment` (`normalizeText(segmentText)`),
   * or `null` if not found. Preserves accurate offsets across Vietnamese diacritics and spaced PDF glyphs.
   */
  function findNormalizedNameSpan(normalizedSegment, studentName) {
    const normalizedTarget = normalizeText(studentName);
    if (!normalizedTarget || !normalizedSegment) {
      return null;
    }

    const exactRegex = new RegExp("(^|\\s)(" + escapeRegExp(normalizedTarget) + ")(?=\\s|$)");
    const exactMatch = exactRegex.exec(normalizedSegment);
    if (exactMatch) {
      const start = exactMatch.index + (exactMatch[1] ? exactMatch[1].length : 0);
      return { start: start, end: start + exactMatch[2].length };
    }

    const tokens = normalizedTarget.split(" ").filter(Boolean);
    if (tokens.length >= 2 && tokens.every((tk) => hasBoundedPhrase(normalizedSegment, tk))) {
      const firstTokenRegex = new RegExp("(^|\\s)(" + escapeRegExp(tokens[0]) + ")(?=\\s|$)", "g");
      let tokenMatch;
      while ((tokenMatch = firstTokenRegex.exec(normalizedSegment)) !== null) {
        const tokenStart = tokenMatch.index + (tokenMatch[1] ? tokenMatch[1].length : 0);
        const rawStart = Math.max(0, tokenStart - 35);
        const rawEnd = Math.min(normalizedSegment.length, tokenStart + normalizedTarget.length + 40);
        let left = rawStart;
        while (left > 0 && normalizedSegment[left - 1] !== " ") left -= 1;
        let right = rawEnd;
        while (right < normalizedSegment.length && normalizedSegment[right] !== " ") right += 1;
        const windowSlice = normalizedSegment.slice(left, right);
        if (tokens.every((tk) => hasBoundedPhrase(windowSlice, tk)) && singleCharTokensValid(windowSlice, tokens)) {
          let minOff = windowSlice.length;
          let maxOff = 0;
          for (const tk of tokens) {
            const tkMatch = new RegExp("(^|\\s)(" + escapeRegExp(tk) + ")(?=\\s|$)").exec(windowSlice);
            if (tkMatch) {
              const s = tkMatch.index + (tkMatch[1] ? tkMatch[1].length : 0);
              const e = s + tkMatch[2].length;
              if (s < minOff) minOff = s;
              if (e > maxOff) maxOff = e;
            }
          }
          return { start: left + minOff, end: left + maxOff };
        }
      }
    }

    if (tokens.length >= 2 || normalizedTarget.length >= 4) {
      const spacedGlyphPattern = normalizedTarget
        .replace(/\s+/g, "")
        .split("")
        .map((ch) => escapeRegExp(ch))
        .join("\\s+");
      const glyphRegex = new RegExp("(^|\\s)(" + spacedGlyphPattern + ")(?=\\s|$)");
      const glyphMatch = glyphRegex.exec(normalizedSegment);
      if (glyphMatch) {
        const start = glyphMatch.index + (glyphMatch[1] ? glyphMatch[1].length : 0);
        return { start: start, end: start + glyphMatch[2].length };
      }
    }

    return null;
  }

  function lineHasNearbyMatch(lineText, studentId, studentName) {
    if (!containsExactStudentId(lineText, studentId) || !containsNormalizedStudentName(lineText, studentName)) {
      return false;
    }
    const matchers = [
      new RegExp("(^|\\D)(" + escapeRegExp(studentId) + ")(?=\\D|$)", "g"),
      buildSpacedIdRegex(studentId, "g")
    ];
    for (const idRegex of matchers) {
      let m;
      while ((m = idRegex.exec(lineText)) !== null) {
        const idStart = m.index + (m[1] ? m[1].length : 0);
        const idEnd = idStart + m[0].length - (m[1] ? m[1].length : 0);
        const afterSlice = lineText.slice(idEnd, Math.min(lineText.length, idEnd + PROXIMITY_WINDOW_CHARS));
        const beforeSlice = lineText.slice(Math.max(0, idStart - PROXIMITY_WINDOW_CHARS), idStart);

        const normAfter = normalizeText(afterSlice);
        const afterSpan = findNormalizedNameSpan(normAfter, studentName);
        if (afterSpan) {
          const betweenNorm = normAfter.slice(0, afterSpan.start);
          if (
            !hasInterveningDifferentId(betweenNorm, studentId) &&
            !hasInterveningDifferentId(collapseSpacedGlyphs(betweenNorm), studentId)
          ) {
            return true;
          }
        }

        const normBefore = normalizeText(beforeSlice);
        const beforeSpan = findNormalizedNameSpan(normBefore, studentName);
        if (beforeSpan) {
          const betweenNorm = normBefore.slice(beforeSpan.end);
          if (
            !hasInterveningDifferentId(betweenNorm, studentId) &&
            !hasInterveningDifferentId(collapseSpacedGlyphs(betweenNorm), studentId)
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Determines whether exact Student ID and normalized Student Name co-occur on the same record/nearby
   * (`"nearby"`), appear only in separate sections/records (`"separate"`), or do not both match (`"none"`).
   */
  function checkRecordProximity(rawText, studentId, rawOrNormalizedName) {
    if (!rawText || !STUDENT_ID_REGEX.test(studentId) || !rawOrNormalizedName) {
      return "none";
    }
    const boundedText = String(rawText).slice(0, MAX_PAYLOAD_CHARS);
    if (!containsExactStudentId(boundedText, studentId) || !containsNormalizedStudentName(boundedText, rawOrNormalizedName)) {
      return "none";
    }

    const lines = boundedText.split(/\r?\n/);
    for (const line of lines) {
      if (line && lineHasNearbyMatch(line, studentId, rawOrNormalizedName)) {
        return "nearby";
      }
    }
    return "separate";
  }

  const api = {
    MAX_PAYLOAD_CHARS: MAX_PAYLOAD_CHARS,
    STUDENT_ID_REGEX: STUDENT_ID_REGEX,
    normalizeText: normalizeText,
    collapseSpacedGlyphs: collapseSpacedGlyphs,
    escapeRegExp: escapeRegExp,
    validateStudentId: validateStudentId,
    validateStudentName: validateStudentName,
    validateInputs: validateInputs,
    containsExactStudentId: containsExactStudentId,
    containsNormalizedStudentName: containsNormalizedStudentName,
    checkRecordProximity: checkRecordProximity
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else if (rootScope) {
    rootScope.OUExposureModules = rootScope.OUExposureModules || {};
    rootScope.OUExposureModules.validation = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
