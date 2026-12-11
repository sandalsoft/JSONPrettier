import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../extension/content.js");

// Minimal deterministic DOM shim for zero-dependency testing of content.js
class MockClassList {
  constructor(owner) {
    this.owner = owner;
  }
  _getSet() {
    return new Set((this.owner.className || "").split(/\s+/).filter(Boolean));
  }
  _saveSet(set) {
    this.owner.className = Array.from(set).join(" ");
  }
  add(...tokens) {
    const set = this._getSet();
    for (const t of tokens) set.add(t);
    this._saveSet(set);
  }
  remove(...tokens) {
    const set = this._getSet();
    for (const t of tokens) set.delete(t);
    this._saveSet(set);
  }
  contains(token) {
    return this._getSet().has(token);
  }
  toggle(token) {
    const set = this._getSet();
    if (set.has(token)) {
      set.delete(token);
      this._saveSet(set);
      return false;
    }
    set.add(token);
    this._saveSet(set);
    return true;
  }
}

class MockTextNode {
  constructor(text) {
    this.nodeType = 3;
    this.nodeValue = String(text);
    this.parentNode = null;
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(val) {
    this.nodeValue = String(val);
  }
}

class MockElement {
  constructor(tagName) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.id = "";
    this.className = "";
    this.classList = new MockClassList(this);
    this.attributes = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.type = "";
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(val) {
    this.childNodes = [];
    if (val !== undefined && val !== null && String(val).length > 0) {
      this.appendChild(new MockTextNode(val));
    }
  }
  appendChild(node) {
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore(newNode, refNode) {
    if (!refNode) {
      return this.appendChild(newNode);
    }
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) {
      return this.appendChild(newNode);
    }
    newNode.parentNode = this;
    this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      node.parentNode = null;
    }
    return node;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(fn);
  }
  dispatchEvent(event) {
    const list = this.listeners.get(event.type) || [];
    for (const fn of list) {
      fn(event);
    }
  }
  querySelectorAll(selector) {
    const selectors = selector.split(",").map((s) => s.trim());
    const results = [];
    function matchesOne(el, sel) {
      if (sel.startsWith(".")) {
        return el.classList.contains(sel.slice(1));
      }
      if (sel.startsWith("#")) {
        return el.id === sel.slice(1);
      }
      const attrMatch = /^([a-z0-9]+)\[([^=]+)='([^']+)'\]$/i.exec(sel);
      if (attrMatch) {
        return el.tagName === attrMatch[1].toUpperCase() && el.getAttribute(attrMatch[2]) === attrMatch[3];
      }
      return el.tagName === sel.toUpperCase();
    }
    function walk(node) {
      for (const child of node.children) {
        if (selectors.some((s) => matchesOne(child, s))) {
          results.push(child);
        }
        walk(child);
      }
    }
    walk(this);
    return results;
  }
}

class MockDocument {
  constructor(contentType = "application/json") {
    this.contentType = contentType;
    this.documentElement = new MockElement("html");
    this.head = new MockElement("head");
    this.body = new MockElement("body");
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tagName) {
    return new MockElement(tagName);
  }
  createTextNode(text) {
    return new MockTextNode(text);
  }
  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }
}

test("sanitizeIndent parses, defaults to 4, and clamps to [0, 16]", () => {
  assert.equal(core.sanitizeIndent(undefined), 4);
  assert.equal(core.sanitizeIndent(null), 4);
  assert.equal(core.sanitizeIndent(""), 4);
  assert.equal(core.sanitizeIndent("abc"), 4);
  assert.equal(core.sanitizeIndent("4"), 4);
  assert.equal(core.sanitizeIndent("2"), 2);
  assert.equal(core.sanitizeIndent("0"), 0);
  assert.equal(core.sanitizeIndent("-3"), 0);
  assert.equal(core.sanitizeIndent("99"), 16);
  assert.equal(core.sanitizeIndent(" 8 "), 8);
});

test("isJsonMimeType recognizes standard and +json MIME types", () => {
  assert.equal(core.isJsonMimeType("application/json"), true);
  assert.equal(core.isJsonMimeType("application/json; charset=utf-8"), true);
  assert.equal(core.isJsonMimeType("application/vnd.api+json; charset=UTF-8"), true);
  assert.equal(core.isJsonMimeType("application/problem+json"), true);
  assert.equal(core.isJsonMimeType("text/json"), true);
  assert.equal(core.isJsonMimeType("text/html"), false);
  assert.equal(core.isJsonMimeType("text/plain"), false);
  assert.equal(core.isJsonMimeType(""), false);
});

test("extractPayloadFromDocument auto-detects application/json and text/plain JSON", () => {
  const doc1 = new MockDocument("application/json");
  const pre1 = doc1.createElement("pre");
  pre1.textContent = '{"ok":true,"count":3}';
  doc1.body.appendChild(pre1);

  const res1 = core.extractPayloadFromDocument(doc1, "https://api.example.com/data");
  assert.equal(res1.kind, "auto");
  assert.deepEqual(res1.parsed, { ok: true, count: 3 });

  const doc2 = new MockDocument("text/plain");
  const pre2 = doc2.createElement("pre");
  pre2.textContent = "[1, 2, 3]";
  doc2.body.appendChild(pre2);

  const res2 = core.extractPayloadFromDocument(doc2, "https://raw.example.com/list");
  assert.equal(res2.kind, "auto");
  assert.deepEqual(res2.parsed, [1, 2, 3]);
});

test("extractPayloadFromDocument flags malformed JSON MIME or .json URL as candidate", () => {
  const doc1 = new MockDocument("application/json");
  const pre1 = doc1.createElement("pre");
  pre1.textContent = '{"broken": }';
  doc1.body.appendChild(pre1);

  const res1 = core.extractPayloadFromDocument(doc1, "https://api.example.com/broken");
  assert.equal(res1.kind, "candidate");

  const doc2 = new MockDocument("text/plain");
  const pre2 = doc2.createElement("pre");
  pre2.textContent = "not valid json";
  doc2.body.appendChild(pre2);

  const res2 = core.extractPayloadFromDocument(doc2, "https://example.com/config.json");
  assert.equal(res2.kind, "candidate");
});

test("extractPayloadFromDocument leaves normal HTML pages completely untouched", () => {
  const doc = new MockDocument("text/html");
  const nav = doc.createElement("nav");
  const pre = doc.createElement("pre");
  pre.textContent = '{"snippet": true}';
  doc.body.appendChild(nav);
  doc.body.appendChild(pre);

  assert.equal(core.extractPayloadFromDocument(doc, "https://docs.example.com/api").kind, "none");

  // Even a single <pre> in an HTML page with a <script> or <style> must not be hijacked
  const doc2 = new MockDocument("text/html");
  doc2.head.appendChild(doc2.createElement("style"));
  const pre2 = doc2.createElement("pre");
  pre2.textContent = '{"snippet": true}';
  doc2.body.appendChild(pre2);

  assert.equal(core.extractPayloadFromDocument(doc2, "https://docs.example.com/page").kind, "none");
});

test("buildJsonDom applies distinct classes per data type and preserves exact JSON.stringify textContent", () => {
  const sample = {
    objectKey: { nested: "value", emptyObj: {} },
    arrayKey: [1, 2.5, true, false, null, [], "<img src=x onerror=alert(1)>"],
    escaped: "line1\nline2\t\"quoted\"\\slash",
  };

  for (const indent of [4, 2, 0]) {
    const doc = new MockDocument("application/json");
    const dom = core.buildJsonDom(doc, sample, indent);

    // Exact copy-paste invariant
    assert.equal(dom.textContent, JSON.stringify(sample, null, indent));

    // Distinct data-type CSS classes present
    assert.ok(dom.querySelectorAll(".jp-brace-object").length > 0);
    assert.ok(dom.querySelectorAll(".jp-key").length > 0);
    assert.ok(dom.querySelectorAll(".jp-bracket-array").length > 0);
    assert.ok(dom.querySelectorAll(".jp-string").length > 0);
    assert.ok(dom.querySelectorAll(".jp-number").length > 0);
    assert.ok(dom.querySelectorAll(".jp-boolean").length > 0);
    assert.ok(dom.querySelectorAll(".jp-null").length > 0);

    // Verify toggle buttons and summary spans carry zero textContent (pure CSS pseudo-elements)
    for (const toggle of dom.querySelectorAll(".jp-toggle")) {
      assert.equal(toggle.textContent, "");
    }
    for (const summary of dom.querySelectorAll(".jp-summary")) {
      assert.equal(summary.textContent, "");
    }
  }
});

test("mountJsonPrettier auto-formats Tier 1, toggles raw/pretty, and updates indent live", () => {
  const doc = new MockDocument("application/json");
  const pre = doc.createElement("pre");
  pre.textContent = '{"a":1,"b":[true,null]}';
  doc.body.appendChild(pre);

  const detection = core.extractPayloadFromDocument(doc, "https://api.example.com/item");
  assert.equal(detection.kind, "auto");

  let savedIndent = null;
  const fakeStorage = {
    set(obj) {
      savedIndent = obj.indentSpaces;
    },
  };

  const ui = core.mountJsonPrettier(doc, detection, 4, { storageApi: fakeStorage });

  assert.equal(doc.documentElement.classList.contains("jp-active"), true);
  assert.equal(ui.prettyCheckbox.checked, true);
  assert.equal(ui.indentInput.value, "4");
  assert.equal(ui.prettyRoot.hidden, false);
  assert.equal(ui.rawPre.hidden, true);
  assert.equal(ui.prettyRoot.textContent, JSON.stringify({ a: 1, b: [true, null] }, null, 4));

  // Change indent to 2 spaces
  ui.indentInput.value = "2";
  ui.indentInput.dispatchEvent({ type: "input" });
  assert.equal(savedIndent, 2);
  assert.equal(ui.prettyRoot.textContent, JSON.stringify({ a: 1, b: [true, null] }, null, 2));

  // Uncheck pretty print -> reveals raw JSON
  ui.prettyCheckbox.checked = false;
  ui.prettyCheckbox.dispatchEvent({ type: "change" });
  assert.equal(ui.prettyRoot.hidden, true);
  assert.equal(ui.rawPre.hidden, false);
});

test("mountJsonPrettier handles Tier 2 candidate (unchecked by default, formats or shows error on toggle)", () => {
  const doc = new MockDocument("application/json");
  const pre = doc.createElement("pre");
  pre.textContent = '{"invalid": }';
  doc.body.appendChild(pre);

  const detection = core.extractPayloadFromDocument(doc, "https://api.example.com/bad");
  assert.equal(detection.kind, "candidate");

  const ui = core.mountJsonPrettier(doc, detection, 4);
  assert.equal(ui.prettyCheckbox.checked, false);
  assert.equal(ui.prettyRoot.hidden, true);
  assert.equal(ui.rawPre.hidden, false);

  // Attempting to enable pretty print on malformed JSON shows error and stays raw
  ui.prettyCheckbox.checked = true;
  ui.prettyCheckbox.dispatchEvent({ type: "change" });
  assert.equal(ui.prettyCheckbox.checked, false);
  assert.equal(ui.rawPre.hidden, false);
  assert.match(ui.status.textContent, /^Invalid JSON:/);
  assert.equal(ui.status.className.includes("jp-status-error"), true);
});
