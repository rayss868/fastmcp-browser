import assert from 'node:assert/strict';
import test from 'node:test';

// engine.js touches bare document/window/MutationObserver globals at module
// scope, so they are faked before the dynamic import, the same way
// engine-snapshot.test.mjs does it.
const nodes = [
  { tagName: 'BUTTON', role: 'button', text: 'Save' }
];
for (const node of nodes) {
  node.getAttribute = key => (key === 'role' ? node.role : null);
  node.getBoundingClientRect = () => ({ x: 1, y: 2, width: 30, height: 10 });
  node.isConnected = true;
  node.textContent = node.text;
}

// A LinkedIn-style page: the window never scrolls, a container does.
const container = {
  tagName: 'DIV',
  scrollTop: 0, scrollLeft: 0, scrollHeight: 4000, clientHeight: 700, scrollWidth: 1200, clientWidth: 1200,
  parentElement: null,
  scrollBy(dx, dy) {
    // real elements clamp at the scroll range, so moving past the edge is a no-op
    this.scrollTop = Math.max(0, Math.min(this.scrollTop + dy, this.scrollHeight - this.clientHeight));
    this.scrollLeft = Math.max(0, Math.min(this.scrollLeft + dx, this.scrollWidth - this.clientWidth));
  },
  getAttribute: () => null
};

globalThis.document = {
  title: 'Fixture',
  // The scroller must be reachable from a plain element query too: pageGeometry
  // looks up the largest scrollable element, which is how it discovers a
  // container that the one-viewport-tall document hides.
  querySelectorAll: selector => (String(selector).includes('div') ? [container] : nodes),
  querySelector: () => null,
  getElementById: () => null,
  documentElement: { scrollHeight: 900 },
  body: { scrollHeight: 900, innerText: 'Page text' },
  activeElement: container,
  elementFromPoint: () => container
};
globalThis.location = { href: 'https://fixture.test/' };
let windowScrollY = 0;
globalThis.window = {
  location: globalThis.location,
  getComputedStyle: node => (node === container
    ? { display: 'block', visibility: 'visible', overflowY: 'auto', overflowX: 'hidden' }
    : { display: 'block', visibility: 'visible', overflowY: 'visible', overflowX: 'visible' }),
  HTMLInputElement: class {},
  HTMLButtonElement: class {},
  HTMLFormElement: class {},
  CSS: { escape: value => value },
  innerHeight: 700,
  innerWidth: 1200,
  scrollX: 0,
  get scrollY() { return windowScrollY; },
  scrollBy() { /* the window itself cannot move, like a LinkedIn profile */ }
};
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
// The stealth scroller emits raw WheelEvents; the fixture has no DOM classes.
globalThis.WheelEvent = class {
  constructor(type, init = {}) {
    this.type = type;
    this.deltaY = init.deltaY ?? 0;
    this.deltaX = init.deltaX ?? 0;
  }
};

await import('../src/content/engine.js');
const engine = globalThis.window.__fastMcp;

test('a window that cannot scroll falls back to the scrollable container and says so', () => {
  const result = engine.scroll({ y: 2000 });

  assert.equal(result.moved, true, 'the container moved, so the scroll succeeded');
  assert.equal(result.container, true, 'the caller learns a container, not the window, scrolled');
  assert.equal(result.hint, 'The window did not scroll; the page scrolls inside a container, which was scrolled instead.');
  assert.equal(container.scrollTop, 2000);
});

test('scroll always reports geometry so lazy-load state is visible', () => {
  const result = engine.scroll({ y: 10 });

  assert.equal(typeof result.geometry.scrollY, 'number');
  assert.equal(result.geometry.viewportHeight, 700);
  // The inner container holds 4000px of content behind a 900px-tall document,
  // so the container height is the honest page height.
  assert.equal(result.geometry.pageHeight, 4000);
  assert.equal(result.geometry.belowFold, true);
});

test('a no-op delta comes back with moved:false and a hint, never a silent y:0', () => {
  container.scrollTop = container.scrollHeight - container.clientHeight; // parked at its true max
  const result = engine.scroll({ y: 500 });

  assert.equal(result.moved, false);
  assert.equal(typeof result.hint, 'string');
  assert.ok(result.hint.length > 0);
});

test('stealth scroll caps its step count so a large delta cannot stall the call', async () => {
  // Each step awaits a sleep that Chrome stretches in a background tab, so an
  // uncapped ceil(delta / 100) made a 1500px stealth scroll take ~15 s and one
  // call timed out at 15 s outright.
  let wheelEvents = 0;
  const originalDispatch = container.dispatchEvent;
  container.dispatchEvent = () => { wheelEvents += 1; return true; };
  try {
    const started = Date.now();
    const result = await engine.scroll({ stealth: true, y: 1500 });
    const elapsed = Date.now() - started;
    assert.ok(wheelEvents <= 8 * 3, `step count must be capped, saw ${wheelEvents} wheel events`);
    assert.ok(elapsed < 1200, `stealth scroll must not stall, took ${elapsed} ms`);
    assert.equal(typeof result.moved, 'boolean');
  } finally {
    container.dispatchEvent = originalDispatch;
  }
});

test('geometry reads the inner scroller when the document is only one viewport tall', () => {
  // Container-scrolled SPA: document.scrollHeight === innerHeight, so the old
  // pageGeometry reported belowFold:false while thousands of pixels of content
  // still waited below inside the list container.
  container.scrollTop = 0;
  const result = engine.scroll({ y: 0 });
  assert.equal(result.geometry.pageHeight, 4000, 'pageHeight must come from the inner scroller');
  assert.equal(result.geometry.belowFold, true, 'content still waits below the fold');
});

test('a ref target reports movement of its scroll container, not the window', () => {
  // LinkedIn's certifications list renders inside a scrollable container that
  // the window-level check never sees: window.scrollY stays 0 while the list
  // really moves. The old code read that as moved:false and the caller retried
  // a scroll that had already worked.
  const inner = { ...container, scrollTop: 0, parentElement: container };
  container.scrollTop = 0;
  const target = {
    tagName: 'DIV', role: null, text: 'Certification', isConnected: true,
    parentElement: inner,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 10, height: 10 }),
    textContent: 'Certification',
    scrollIntoView() { container.scrollTop = 250; }
  };
  const originalQuerySelector = globalThis.document.querySelector;
  globalThis.document.querySelector = selector => (selector === '#cert' ? target : originalQuerySelector.call(globalThis.document, selector));
  try {
    const result = engine.scroll({ selector: '#cert' });
    assert.equal(result.moved, true, 'the container moved, so the scroll succeeded');
    assert.equal(result.container, true, 'the caller learns a container, not the window, moved');
    assert.equal(result.y, 250, 'the reported offset is the container scrollTop');
  } finally {
    globalThis.document.querySelector = originalQuerySelector;
  }
});

test('a ref/selector target scrolls via scrollIntoView', () => {
  let called = null;
  const target = {
    tagName: 'SECTION', role: null, text: 'Experience', isConnected: true,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ x: 0, y: 5000, width: 10, height: 10 }),
    textContent: 'Experience',
    scrollIntoView(options) { called = options; }
  };
  const originalQuerySelector = globalThis.document.querySelector;
  globalThis.document.querySelector = selector => (selector === '#experience' ? target : originalQuerySelector.call(globalThis.document, selector));
  try {
    const result = engine.scroll({ selector: '#experience' });
    assert.ok(called, 'scrollIntoView must run on the resolved element');
    assert.equal(called.block, 'center');
    assert.equal(typeof result.moved, 'boolean');
    assert.ok(result.geometry);
  } finally {
    globalThis.document.querySelector = originalQuerySelector;
  }
});
