(function (globalScope) {
  "use strict";

  const DEFAULT_INDENT = 4;
  const MIN_INDENT = 0;
  const MAX_INDENT = 16;
  const MAX_AUTO_FORMAT_BYTES = 5 * 1024 * 1024;
  const STORAGE_KEY_INDENT = "indentSpaces";

  /**
   * Parse and clamp an indent space count to [0, 16], falling back to 4.
   */
  function sanitizeIndent(value, fallback) {
    const defaultVal = typeof fallback === "number" ? fallback : DEFAULT_INDENT;
    if (value === null || value === undefined) {
      return defaultVal;
    }
    const text = String(value).trim();
    if (text === "" || !/^-?\d+$/.test(text)) {
      return defaultVal;
    }
    const parsed = Number.parseInt(text, 10);
    if (!Number.isFinite(parsed)) {
      return defaultVal;
    }
    if (parsed < MIN_INDENT) {
      return MIN_INDENT;
    }
    if (parsed > MAX_INDENT) {
      return MAX_INDENT;
    }
    return parsed;
  }

  /**
   * Return true if the document MIME type is a JSON media type.
   */
  function isJsonMimeType(contentType) {
    if (!contentType || typeof contentType !== "string") {
      return false;
    }
    const mime = contentType.split(";")[0].trim().toLowerCase();
    if (mime === "application/json" || mime === "text/json") {
      return true;
    }
    return /^application\/[a-z0-9.+-]+\+json$/.test(mime);
  }

  function hasJsonFileExtension(locationHref) {
    if (!locationHref || typeof locationHref !== "string") {
      return false;
    }
    try {
      const url = new URL(locationHref);
      return /\.jsonl?$/i.test(url.pathname);
    } catch (_err) {
      return /\.jsonl?(?:[?#]|$)/i.test(locationHref);
    }
  }

  function getDirectNonWhitespaceText(body) {
    if (!body || !body.childNodes) {
      return "";
    }
    let text = "";
    for (let i = 0; i < body.childNodes.length; i += 1) {
      const node = body.childNodes[i];
      if (node.nodeType === 3) {
        const trimmed = (node.nodeValue || "").trim();
        if (trimmed.length > 0) {
          text += trimmed;
        }
      }
    }
    return text;
  }

  /**
   * Inspect a document and classify it as:
   * - { kind: "auto", rawText, parsed, sourcePre }
   * - { kind: "candidate", rawText, sourcePre, reason }
   * - { kind: "none" }
   */
  function extractPayloadFromDocument(doc, locationHref) {
    if (!doc || !doc.body) {
      return { kind: "none" };
    }

    const contentType = (doc.contentType || "").split(";")[0].trim().toLowerCase();
    const jsonMime = isJsonMimeType(contentType);
    const jsonUrl = hasJsonFileExtension(locationHref);
    const isHtml = contentType === "text/html" || contentType === "application/xhtml+xml";
    const isPlain = contentType === "text/plain" || contentType === "";

    const body = doc.body;
    const children = body.children || [];
    let sourcePre = null;
    let rawText = null;

    if (
      children.length === 1 &&
      children[0].tagName &&
      children[0].tagName.toUpperCase() === "PRE" &&
      getDirectNonWhitespaceText(body) === ""
    ) {
      if (isHtml) {
        const hasRichHtml =
          typeof doc.querySelectorAll === "function" &&
          doc.querySelectorAll("script, style, link[rel='stylesheet'], nav, header, main, article, div").length > 0;
        if (hasRichHtml) {
          return { kind: "none" };
        }
      }
      sourcePre = children[0];
      rawText = sourcePre.textContent || "";
    } else if (children.length === 0 && !isHtml) {
      rawText = body.textContent || "";
    } else {
      return { kind: "none" };
    }

    const trimmed = rawText.trim();
    if (trimmed.length === 0) {
      return { kind: "none" };
    }

    const looksLikeContainer = trimmed[0] === "{" || trimmed[0] === "[";

    // On HTML documents without a JSON MIME type, require either container syntax or .json URL
    if (isHtml && !jsonMime && !looksLikeContainer && !jsonUrl) {
      return { kind: "none" };
    }

    // Tier 1: Auto-detect pure JSON within safe auto-format size threshold
    if (rawText.length <= MAX_AUTO_FORMAT_BYTES && (jsonMime || looksLikeContainer)) {
      try {
        const parsed = JSON.parse(trimmed);
        return {
          kind: "auto",
          rawText: rawText,
          parsed: parsed,
          sourcePre: sourcePre,
        };
      } catch (_parseErr) {
        // Fall through to Tier 2 check
      }
    }

    // Tier 2: Candidate JSON page (oversized, malformed JSON MIME, .json URL, or plain-text container)
    if (jsonMime || jsonUrl || (isPlain && looksLikeContainer)) {
      return {
        kind: "candidate",
        rawText: rawText,
        sourcePre: sourcePre,
        reason: rawText.length > MAX_AUTO_FORMAT_BYTES ? "large" : "unparsed",
      };
    }

    return { kind: "none" };
  }

  function formatByteSize(bytes) {
    if (bytes < 1024) {
      return bytes + " B";
    }
    if (bytes < 1024 * 1024) {
      return (bytes / 1024).toFixed(1) + " KB";
    }
    return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  }

  function describeJsonValue(value, byteLength) {
    let label;
    if (value === null) {
      label = "Null";
    } else if (Array.isArray(value)) {
      const count = value.length;
      label = "Array · " + count + (count === 1 ? " item" : " items");
    } else if (typeof value === "object") {
      const count = Object.keys(value).length;
      label = "Object · " + count + (count === 1 ? " key" : " keys");
    } else if (typeof value === "string") {
      label = "String";
    } else if (typeof value === "number") {
      label = "Number";
    } else if (typeof value === "boolean") {
      label = "Boolean";
    } else {
      label = "JSON";
    }
    return label + " · " + formatByteSize(byteLength);
  }

  function createSpan(doc, className, text) {
    const el = doc.createElement("span");
    el.className = className;
    if (text !== undefined && text !== null) {
      el.textContent = text;
    }
    return el;
  }

  /**
   * Build a syntax-highlighted DOM node for any JSON value.
   * Preserves exact whitespace so node.textContent === JSON.stringify(value, null, indentSpaces).
   */
  function buildJsonDom(doc, value, indentSpaces) {
    const indent = sanitizeIndent(indentSpaces, DEFAULT_INDENT);
    const useNewlines = indent > 0;
    const colonText = useNewlines ? ": " : ":";

    function renderNode(val, depth) {
      if (val === null) {
        return createSpan(doc, "jp-null", "null");
      }

      const valueType = typeof val;
      if (valueType === "string") {
        return createSpan(doc, "jp-string", JSON.stringify(val));
      }
      if (valueType === "number") {
        return createSpan(doc, "jp-number", JSON.stringify(val));
      }
      if (valueType === "boolean") {
        return createSpan(doc, "jp-boolean", val ? "true" : "false");
      }

      if (Array.isArray(val)) {
        if (val.length === 0) {
          const emptyArr = createSpan(doc, "jp-collection jp-array");
          emptyArr.appendChild(createSpan(doc, "jp-bracket-array", "["));
          emptyArr.appendChild(createSpan(doc, "jp-bracket-array", "]"));
          return emptyArr;
        }

        const container = createSpan(doc, "jp-collection jp-array");
        const toggle = doc.createElement("button");
        toggle.type = "button";
        toggle.className = "jp-toggle";
        toggle.setAttribute("aria-label", "Toggle array");
        toggle.setAttribute("aria-expanded", "true");
        container.appendChild(toggle);

        container.appendChild(createSpan(doc, "jp-bracket-array", "["));

        const summary = createSpan(doc, "jp-summary jp-summary-array");
        summary.setAttribute("data-summary", val.length + (val.length === 1 ? " item" : " items"));
        container.appendChild(summary);

        const childrenWrap = createSpan(doc, "jp-children");
        const childIndent = useNewlines ? " ".repeat(indent * (depth + 1)) : "";
        const closeIndent = useNewlines ? " ".repeat(indent * depth) : "";

        if (useNewlines) {
          childrenWrap.appendChild(doc.createTextNode("\n"));
        }

        for (let i = 0; i < val.length; i += 1) {
          if (childIndent) {
            childrenWrap.appendChild(doc.createTextNode(childIndent));
          }
          childrenWrap.appendChild(renderNode(val[i], depth + 1));
          if (i < val.length - 1) {
            childrenWrap.appendChild(createSpan(doc, "jp-punct", ","));
          }
          if (useNewlines) {
            childrenWrap.appendChild(doc.createTextNode("\n"));
          }
        }

        if (closeIndent) {
          childrenWrap.appendChild(doc.createTextNode(closeIndent));
        }

        container.appendChild(childrenWrap);
        container.appendChild(createSpan(doc, "jp-bracket-array", "]"));
        return container;
      }

      if (valueType === "object") {
        const keys = Object.keys(val);
        if (keys.length === 0) {
          const emptyObj = createSpan(doc, "jp-collection jp-object");
          emptyObj.appendChild(createSpan(doc, "jp-brace-object", "{"));
          emptyObj.appendChild(createSpan(doc, "jp-brace-object", "}"));
          return emptyObj;
        }

        const container = createSpan(doc, "jp-collection jp-object");
        const toggle = doc.createElement("button");
        toggle.type = "button";
        toggle.className = "jp-toggle";
        toggle.setAttribute("aria-label", "Toggle object");
        toggle.setAttribute("aria-expanded", "true");
        container.appendChild(toggle);

        container.appendChild(createSpan(doc, "jp-brace-object", "{"));

        const summary = createSpan(doc, "jp-summary jp-summary-object");
        summary.setAttribute("data-summary", keys.length + (keys.length === 1 ? " key" : " keys"));
        container.appendChild(summary);

        const childrenWrap = createSpan(doc, "jp-children");
        const childIndent = useNewlines ? " ".repeat(indent * (depth + 1)) : "";
        const closeIndent = useNewlines ? " ".repeat(indent * depth) : "";

        if (useNewlines) {
          childrenWrap.appendChild(doc.createTextNode("\n"));
        }

        for (let i = 0; i < keys.length; i += 1) {
          const key = keys[i];
          if (childIndent) {
            childrenWrap.appendChild(doc.createTextNode(childIndent));
          }
          childrenWrap.appendChild(createSpan(doc, "jp-key", JSON.stringify(key)));
          childrenWrap.appendChild(createSpan(doc, "jp-punct", colonText));
          childrenWrap.appendChild(renderNode(val[key], depth + 1));
          if (i < keys.length - 1) {
            childrenWrap.appendChild(createSpan(doc, "jp-punct", ","));
          }
          if (useNewlines) {
            childrenWrap.appendChild(doc.createTextNode("\n"));
          }
        }

        if (closeIndent) {
          childrenWrap.appendChild(doc.createTextNode(closeIndent));
        }

        container.appendChild(childrenWrap);
        container.appendChild(createSpan(doc, "jp-brace-object", "}"));
        return container;
      }

      return createSpan(doc, "jp-string", String(val));
    }

    return renderNode(value, 0);
  }

  function getStorageApi() {
    try {
      if (globalScope.browser && globalScope.browser.storage && globalScope.browser.storage.local) {
        return globalScope.browser.storage.local;
      }
      if (globalScope.chrome && globalScope.chrome.storage && globalScope.chrome.storage.local) {
        return globalScope.chrome.storage.local;
      }
    } catch (_err) {
      return null;
    }
    return null;
  }

  function loadIndentPreference(storageApi) {
    const api = storageApi !== undefined ? storageApi : getStorageApi();
    if (!api || typeof api.get !== "function") {
      return Promise.resolve(DEFAULT_INDENT);
    }
    try {
      const result = api.get(STORAGE_KEY_INDENT);
      if (result && typeof result.then === "function") {
        return result
          .then(function (data) {
            return sanitizeIndent(data && data[STORAGE_KEY_INDENT], DEFAULT_INDENT);
          })
          .catch(function () {
            return DEFAULT_INDENT;
          });
      }
      return new Promise(function (resolve) {
        api.get(STORAGE_KEY_INDENT, function (data) {
          resolve(sanitizeIndent(data && data[STORAGE_KEY_INDENT], DEFAULT_INDENT));
        });
      });
    } catch (_err) {
      return Promise.resolve(DEFAULT_INDENT);
    }
  }

  function saveIndentPreference(indentSpaces, storageApi) {
    const api = storageApi !== undefined ? storageApi : getStorageApi();
    if (!api || typeof api.set !== "function") {
      return;
    }
    try {
      const payload = {};
      payload[STORAGE_KEY_INDENT] = sanitizeIndent(indentSpaces, DEFAULT_INDENT);
      const result = api.set(payload);
      if (result && typeof result.catch === "function") {
        result.catch(function () {});
      }
    } catch (_err) {
      // Ignore storage write errors in restricted contexts
    }
  }

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  /**
   * Mount the JSONPrettier header bar and formatted/raw views onto the document.
   */
  function mountJsonPrettier(doc, detectionResult, initialIndent, options) {
    const opts = options || {};
    const storageApi = opts.storageApi;
    let currentIndent = sanitizeIndent(initialIndent, DEFAULT_INDENT);
    let parsedValue = detectionResult.kind === "auto" ? detectionResult.parsed : undefined;
    let hasParsed = detectionResult.kind === "auto";
    let isPretty = detectionResult.kind === "auto";
    const rawText = detectionResult.rawText;

    if (doc.documentElement && doc.documentElement.classList) {
      doc.documentElement.classList.add("jp-active");
    }

    // Preserve raw text in #json-prettier-raw
    let rawPre = detectionResult.sourcePre;
    if (rawPre) {
      rawPre.id = "json-prettier-raw";
    } else {
      clearNode(doc.body);
      rawPre = doc.createElement("pre");
      rawPre.id = "json-prettier-raw";
      rawPre.textContent = rawText;
      doc.body.appendChild(rawPre);
    }

    // Build compact top header bar
    const header = doc.createElement("header");
    header.id = "json-prettier-header";

    const brand = createSpan(doc, "jp-brand", "JSONPrettier");
    header.appendChild(brand);

    const prettyLabel = doc.createElement("label");
    prettyLabel.className = "jp-control";
    const prettyCheckbox = doc.createElement("input");
    prettyCheckbox.type = "checkbox";
    prettyCheckbox.id = "jp-toggle-pretty";
    prettyCheckbox.checked = isPretty;
    prettyLabel.appendChild(prettyCheckbox);
    prettyLabel.appendChild(doc.createTextNode("Pretty print"));
    header.appendChild(prettyLabel);

    const indentLabel = doc.createElement("label");
    indentLabel.className = "jp-control";
    indentLabel.appendChild(doc.createTextNode("Indent:"));
    const indentInput = doc.createElement("input");
    indentInput.type = "text";
    indentInput.id = "jp-indent-input";
    indentInput.value = String(currentIndent);
    indentInput.setAttribute("inputmode", "numeric");
    indentInput.setAttribute("maxlength", "2");
    indentInput.setAttribute("aria-label", "Indent spaces");
    indentLabel.appendChild(indentInput);
    header.appendChild(indentLabel);

    const actions = createSpan(doc, "jp-actions");
    const expandAllBtn = doc.createElement("button");
    expandAllBtn.type = "button";
    expandAllBtn.id = "jp-expand-all";
    expandAllBtn.className = "jp-btn";
    expandAllBtn.textContent = "Expand All";
    const collapseAllBtn = doc.createElement("button");
    collapseAllBtn.type = "button";
    collapseAllBtn.id = "jp-collapse-all";
    collapseAllBtn.className = "jp-btn";
    collapseAllBtn.textContent = "Collapse All";
    actions.appendChild(expandAllBtn);
    actions.appendChild(collapseAllBtn);
    header.appendChild(actions);

    const status = createSpan(doc, "jp-status", "");
    status.id = "jp-status";
    header.appendChild(status);

    // Build pretty-printed container
    const prettyRoot = doc.createElement("pre");
    prettyRoot.id = "json-prettier-root";

    // Insert header before rawPre, and prettyRoot after rawPre
    doc.body.insertBefore(header, rawPre);
    doc.body.appendChild(prettyRoot);

    function setStatus(message, isError) {
      status.textContent = message;
      if (isError) {
        status.className = "jp-status jp-status-error";
      } else {
        status.className = "jp-status";
      }
    }

    function setAllCollapsed(collapsed) {
      if (typeof prettyRoot.querySelectorAll !== "function") {
        return;
      }
      const nodes = prettyRoot.querySelectorAll(".jp-collection");
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        const toggle = node.firstElementChild;
        if (!toggle || toggle.className !== "jp-toggle") {
          continue;
        }
        if (collapsed) {
          node.classList.add("jp-collapsed");
          toggle.setAttribute("aria-expanded", "false");
        } else {
          node.classList.remove("jp-collapsed");
          toggle.setAttribute("aria-expanded", "true");
        }
      }
    }

    function renderView() {
      if (!isPretty) {
        prettyRoot.hidden = true;
        rawPre.hidden = false;
        expandAllBtn.disabled = true;
        collapseAllBtn.disabled = true;
        if (hasParsed) {
          setStatus("Raw · " + describeJsonValue(parsedValue, rawText.length), false);
        } else if (detectionResult.reason === "large") {
          setStatus("Large payload (" + formatByteSize(rawText.length) + ") · check Pretty print to format", false);
        } else {
          setStatus("Raw · " + formatByteSize(rawText.length), false);
        }
        return;
      }

      if (!hasParsed) {
        try {
          parsedValue = JSON.parse(rawText.trim());
          hasParsed = true;
        } catch (err) {
          isPretty = false;
          prettyCheckbox.checked = false;
          prettyRoot.hidden = true;
          rawPre.hidden = false;
          expandAllBtn.disabled = true;
          collapseAllBtn.disabled = true;
          setStatus("Invalid JSON: " + (err && err.message ? err.message : "Parse error"), true);
          return;
        }
      }

      clearNode(prettyRoot);
      prettyRoot.appendChild(buildJsonDom(doc, parsedValue, currentIndent));
      prettyRoot.hidden = false;
      rawPre.hidden = true;
      expandAllBtn.disabled = false;
      collapseAllBtn.disabled = false;
      setStatus(describeJsonValue(parsedValue, rawText.length), false);
    }

    prettyCheckbox.addEventListener("change", function () {
      isPretty = Boolean(prettyCheckbox.checked);
      renderView();
    });

    indentInput.addEventListener("input", function () {
      const nextIndent = sanitizeIndent(indentInput.value, DEFAULT_INDENT);
      if (nextIndent !== currentIndent) {
        currentIndent = nextIndent;
        saveIndentPreference(currentIndent, storageApi);
        if (isPretty) {
          renderView();
        }
      }
    });

    indentInput.addEventListener("blur", function () {
      currentIndent = sanitizeIndent(indentInput.value, DEFAULT_INDENT);
      indentInput.value = String(currentIndent);
      saveIndentPreference(currentIndent, storageApi);
      if (isPretty) {
        renderView();
      }
    });

    expandAllBtn.addEventListener("click", function () {
      setAllCollapsed(false);
    });

    collapseAllBtn.addEventListener("click", function () {
      setAllCollapsed(true);
    });

    // Event delegation for collapsible object/array carets and summary badges
    prettyRoot.addEventListener("click", function (event) {
      const target = event && event.target;
      if (!target || !target.classList) {
        return;
      }
      if (target.classList.contains("jp-toggle") || target.classList.contains("jp-summary")) {
        const container = target.parentNode;
        if (!container || !container.classList) {
          return;
        }
        const nowCollapsed = container.classList.toggle("jp-collapsed");
        const toggleBtn = container.firstElementChild;
        if (toggleBtn && toggleBtn.classList && toggleBtn.classList.contains("jp-toggle")) {
          toggleBtn.setAttribute("aria-expanded", nowCollapsed ? "false" : "true");
        }
      }
    });

    renderView();

    return {
      header: header,
      prettyRoot: prettyRoot,
      rawPre: rawPre,
      prettyCheckbox: prettyCheckbox,
      indentInput: indentInput,
      status: status,
      renderView: renderView,
    };
  }

  function initBrowser() {
    if (typeof document === "undefined" || !document.body) {
      return;
    }
    if (document.getElementById("json-prettier-header")) {
      return;
    }
    const href = typeof window !== "undefined" && window.location ? window.location.href : "";
    const detection = extractPayloadFromDocument(document, href);
    if (detection.kind === "none") {
      return;
    }
    loadIndentPreference().then(function (savedIndent) {
      mountJsonPrettier(document, detection, savedIndent);
    });
  }

  const API = {
    DEFAULT_INDENT: DEFAULT_INDENT,
    MIN_INDENT: MIN_INDENT,
    MAX_INDENT: MAX_INDENT,
    MAX_AUTO_FORMAT_BYTES: MAX_AUTO_FORMAT_BYTES,
    sanitizeIndent: sanitizeIndent,
    isJsonMimeType: isJsonMimeType,
    extractPayloadFromDocument: extractPayloadFromDocument,
    buildJsonDom: buildJsonDom,
    formatByteSize: formatByteSize,
    describeJsonValue: describeJsonValue,
    loadIndentPreference: loadIndentPreference,
    saveIndentPreference: saveIndentPreference,
    mountJsonPrettier: mountJsonPrettier,
  };

  if (typeof module === "object" && module.exports) {
    module.exports = API;
  }
  globalScope.JSONPrettierCore = API;

  if (
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    !globalScope.__JP_DISABLE_AUTO_INIT__
  ) {
    initBrowser();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
