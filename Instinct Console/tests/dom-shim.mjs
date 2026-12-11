// Lightweight zero-dependency HTML/DOM harness for testing desk.html, desk.js, and library.js in node:vm.
const VOID_TAGS = new Set(['meta', 'link', 'img', 'input', 'br', 'hr', 'source']);

class ClassList {
  constructor(el) { this.el = el; }
  _set() { return new Set((this.el.attributes.get('class') || '').split(/\s+/).filter(Boolean)); }
  _save(s) { this.el.attributes.set('class', [...s].join(' ')); }
  add(...names) { const s = this._set(); names.forEach(n => n && s.add(n)); this._save(s); }
  remove(...names) { const s = this._set(); names.forEach(n => s.delete(n)); this._save(s); }
  contains(name) { return this._set().has(name); }
  toggle(name, force) {
    const has = this.contains(name);
    const next = force === undefined ? !has : Boolean(force);
    if (next) this.add(name); else this.remove(name);
    return next;
  }
}

class StyleMap {
  constructor(el) { this.el = el; this.props = new Map(); this._cssText = ''; }
  get cssText() { return this._cssText; }
  set cssText(v) { this._cssText = String(v ?? ''); this.el?.attributes.set('style', this._cssText); }
  setProperty(k, v) { this.props.set(k, String(v)); this[k] = String(v); }
  getPropertyValue(k) { return this.props.get(k) ?? this[k] ?? ''; }
}

export class FakeElement {
  constructor(tagName = 'div', ownerDocument = null) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = new StyleMap(this);
    this.classList = new ClassList(this);
    this.listeners = new Map();
    this._text = '';
    this._value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.returnValue = '';
    this.clientWidth = 320;
    this.clientHeight = 40;
    this.width = 320;
    this.height = 40;
    this._captures = new Set();
    if (this.tagName === 'TEMPLATE') {
      this.content = new FakeElement('#fragment', ownerDocument);
    }
  }

  get value() { return this._value; }
  set value(v) { this._value = String(v ?? ''); this._dirtyValue = true; }
  get href() { return this.attributes.get('href') || ''; }
  set href(v) { this.setAttribute('href', v); }
  get id() { return this.attributes.get('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.attributes.get('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get title() { return this.attributes.get('title') || ''; }
  set title(v) { this.setAttribute('title', v); }
  get src() { return this.attributes.get('src') || ''; }
  set src(v) { this.setAttribute('src', v); }
  get placeholder() { return this.attributes.get('placeholder') || ''; }
  set placeholder(v) { this.setAttribute('placeholder', v); }

  get firstChild() { return this.children[0] || null; }
  get firstElementChild() { return this.children.find(c => c.nodeType === 1) || null; }
  get lastElementChild() { return [...this.children].reverse().find(c => c.nodeType === 1) || null; }
  get isConnected() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur === this.ownerDocument?.documentElement || cur === this.ownerDocument?.body;
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map(c => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [];
    this._text = String(v ?? '');
  }

  set innerHTML(html) {
    this.children = [];
    this._text = '';
    const target = this.tagName === 'TEMPLATE' ? this.content : this;
    target.children = [];
    parseInto(target, String(html ?? ''), this.ownerDocument);
  }
  get innerHTML() { return this.textContent; }

  setAttribute(name, val) {
    const str = String(val);
    this.attributes.set(name, str);
    if (name === 'value' && !this._dirtyValue) this.value = str;
    if (name === 'checked') this.checked = true;
    if (name === 'disabled') this.disabled = true;
    if (name === 'hidden') this.hidden = true;
    if (name.startsWith('data-')) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[camel] = str;
    }
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'disabled') this.disabled = false;
    if (name === 'hidden') this.hidden = false;
  }
  hasAttribute(name) { return this.attributes.has(name); }

  append(...nodes) {
    for (const node of nodes) {
      if (node == null) continue;
      if (typeof node === 'string') {
        const span = new FakeElement('#text', this.ownerDocument);
        span.nodeType = 3;
        span._text = node;
        span.parentNode = this;
        this.children.push(span);
      } else if (node.tagName === '#FRAGMENT') {
        this.append(...[...node.children]);
      } else {
        if (node.parentNode) {
          node.parentNode.children = node.parentNode.children.filter(c => c !== node);
        }
        node.parentNode = this;
        this.children.push(node);
      }
    }
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    const existing = [...this.children];
    this.children = [];
    this.append(...nodes, ...existing);
  }
  before(node) {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) {
      if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(c => c !== node);
      node.parentNode = this.parentNode;
      this.parentNode.children.splice(idx, 0, node);
    }
  }
  insertBefore(node, ref) {
    if (!ref) { this.append(node); return node; }
    const idx = this.children.indexOf(ref);
    if (idx === -1) { this.append(node); return node; }
    if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(c => c !== node);
    node.parentNode = this;
    this.children.splice(idx, 0, node);
    return node;
  }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }

  cloneNode(deep = false) {
    const copy = new FakeElement(this.tagName === '#FRAGMENT' ? '#fragment' : this.tagName.toLowerCase(), this.ownerDocument);
    copy.nodeType = this.nodeType;
    copy._text = this._text;
    for (const [k, v] of this.attributes.entries()) copy.setAttribute(k, v);
    copy.value = this.value;
    copy.checked = this.checked;
    copy.disabled = this.disabled;
    copy.hidden = this.hidden;
    if (deep) {
      for (const child of this.children) copy.append(child.cloneNode(true));
      if (this.tagName === 'TEMPLATE') {
        copy.content = this.content.cloneNode(true);
      }
    }
    return copy;
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    if (!this.listeners.has(type)) return;
    this.listeners.set(type, this.listeners.get(type).filter(f => f !== fn));
  }
  dispatchEvent(event) {
    event.target ??= this;
    event.currentTarget = this;
    event.preventDefault ??= () => { event.defaultPrevented = true; };
    event.stopPropagation ??= () => { event._stopped = true; };
    event.stopImmediatePropagation ??= () => { event._stopped = true; event._immediate = true; };
    const prop = this['on' + event.type];
    if (typeof prop === 'function') prop.call(this, event);
    for (const fn of this.listeners.get(event.type) || []) {
      if (event._immediate) break;
      fn.call(this, event);
    }
    if (event.bubbles !== false && !event._stopped && this.parentNode?.dispatchEvent) {
      this.parentNode.dispatchEvent(event);
    }
    return !event.defaultPrevented;
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && this.getAttribute('type') === 'checkbox') this.checked = !this.checked;
    this.dispatchEvent({ type: 'click', bubbles: true, shiftKey: false });
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  setPointerCapture(id) { this._captures.add(id); }
  releasePointerCapture(id) { this._captures.delete(id); }
  hasPointerCapture(id) { return this._captures.has(id); }
  getBoundingClientRect() { return { x: 10, y: 500, top: 500, left: 10, width: this.clientWidth, height: this.clientHeight }; }
  getContext() {
    return {
      clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
      setTransform() {}, scale() {}, createLinearGradient: () => ({ addColorStop() {} }),
    };
  }
  showModal() { this.open = true; this.setAttribute('open', ''); }
  close(ret = '') {
    this.open = false;
    this.removeAttribute('open');
    if (ret !== undefined) this.returnValue = ret;
    this.dispatchEvent({ type: 'close', bubbles: false });
  }

  matches(selector) { return matchesSelector(this, selector); }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const out = [];
    const visit = node => {
      for (const child of node.children) {
        if (child.nodeType === 1) {
          if (matchesSelector(child, selector)) out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }
}

function splitTopLevelCommas(sel) {
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < sel.length; i++) {
    if (sel[i] === '(' || sel[i] === '[') depth++;
    else if (sel[i] === ')' || sel[i] === ']') depth--;
    else if (sel[i] === ',' && depth === 0) {
      parts.push(sel.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(sel.slice(start).trim());
  return parts.filter(Boolean);
}

function matchSingle(el, token) {
  if (!el || el.nodeType !== 1) return false;
  if (token === '*') return true;
  let rest = token;
  if (rest.endsWith(':last-child')) {
    const siblings = (el.parentNode?.children || []).filter(c => c.nodeType === 1);
    if (siblings.at(-1) !== el) return false;
    rest = rest.slice(0, -':last-child'.length);
  }
  const attrMatches = [...rest.matchAll(/\[([^=\]*]+)(?:(\*=|=)"?([^"\]]*)"?)?\]/g)];
  rest = rest.replace(/\[[^\]]+\]/g, '');
  for (const [, attr, op, val] of attrMatches) {
    const actual = el.getAttribute(attr);
    if (actual === null) return false;
    if (op === '=' && actual !== val) return false;
    if (op === '*=' && !actual.includes(val)) return false;
  }
  const idMatch = rest.match(/#([\w-]+)/);
  if (idMatch && el.id !== idMatch[1]) return false;
  rest = rest.replace(/#[\w-]+/g, '');
  const classes = [...rest.matchAll(/\.([\w-]+)/g)].map(m => m[1]);
  for (const cls of classes) if (!el.classList.contains(cls)) return false;
  rest = rest.replace(/\.[\w-]+/g, '').trim();
  if (rest && el.tagName !== rest.toUpperCase()) return false;
  return true;
}

function matchesChain(el, chain) {
  const parts = chain.trim().split(/\s+/);
  let cur = el;
  if (!matchSingle(cur, parts.at(-1))) return false;
  for (let i = parts.length - 2; i >= 0; i--) {
    if (parts[i] === '>') {
      i--;
      cur = cur.parentNode;
      if (!matchSingle(cur, parts[i])) return false;
    } else {
      cur = cur.parentNode;
      while (cur && !matchSingle(cur, parts[i])) cur = cur.parentNode;
      if (!cur) return false;
    }
  }
  return true;
}

function matchesSelector(el, selector) {
  return splitTopLevelCommas(selector).some(part => matchesChain(el, part));
}

function parseAttributes(el, raw) {
  const re = /([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    el.setAttribute(m[1], val);
  }
}

export function parseInto(root, html, doc) {
  const cleaned = html.replace(/<!doctype[^>]*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const tagRe = /<\/?([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g;
  const stack = [root];
  let m;
  while ((m = tagRe.exec(cleaned))) {
    const [full, tag, attrs, text] = m;
    const current = stack.at(-1);
    if (text !== undefined) {
      if (text) {
        if (current.children.length === 0) current._text += text;
        else current.append(text);
      }
      continue;
    }
    const lower = tag.toLowerCase();
    if (full.startsWith('</')) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === lower.toUpperCase()) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = new FakeElement(lower, doc);
    parseAttributes(el, attrs);
    current.append(el);
    const selfClosing = VOID_TAGS.has(lower) || /\/\s*$/.test(attrs);
    if (!selfClosing) {
      stack.push(lower === 'template' ? el.content : el);
    }
  }
}

export function createDOM(html) {
  const doc = {
    documentElement: null,
    body: null,
    head: null,
    activeElement: null,
    listeners: new Map(),
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(_ns, tag) { return new FakeElement(tag, doc); },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    addEventListener(type, fn) {
      if (!doc.listeners.has(type)) doc.listeners.set(type, []);
      doc.listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      event.target ??= doc.activeElement || doc.body;
      event.preventDefault ??= () => { event.defaultPrevented = true; };
      for (const fn of doc.listeners.get(event.type) || []) fn(event);
      return !event.defaultPrevented;
    },
  };
  const holder = new FakeElement('#root', doc);
  parseInto(holder, html, doc);
  doc.documentElement = holder.querySelector('html') || holder;
  doc.head = doc.documentElement.querySelector('head') || new FakeElement('head', doc);
  doc.body = doc.documentElement.querySelector('body') || doc.documentElement;
  doc.activeElement = doc.body;
  return doc;
}
