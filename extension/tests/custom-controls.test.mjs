import assert from 'node:assert/strict';
import test from 'node:test';

const pointerBtn = {
  tagName: 'DIV',
  className: 'p-2 cursor-pointer',
  textContent: '',
  getAttribute: key => (key === 'aria-label' ? 'Edit education Telkom University' : null),
  getBoundingClientRect: () => ({ x: 1, y: 2, width: 24, height: 24 }),
  isConnected: true
};

let ariaChecked = 'true';
let clicks = 0;
const customCheckbox = {
  tagName: 'SPAN',
  className: 'inline-flex',
  textContent: 'Present',
  getAttribute: key => (key === 'role' ? 'checkbox' : key === 'aria-checked' ? ariaChecked : key === 'aria-label' ? 'Present' : null),
  setAttribute: (key, val) => { if (key === 'aria-checked') ariaChecked = String(val); },
  click: () => { clicks += 1; ariaChecked = ariaChecked === 'true' ? 'false' : 'true'; },
  getBoundingClientRect: () => ({ x: 1, y: 30, width: 16, height: 16 }),
  isConnected: true
};

const cssPointerBtn = {
  tagName: 'DIV',
  className: 'custom-card-action',
  textContent: 'Expand section',
  getAttribute: () => null,
  getBoundingClientRect: () => ({ x: 1, y: 60, width: 120, height: 32 }),
  isConnected: true
};

const nodes = [pointerBtn, customCheckbox, cssPointerBtn];
globalThis.HTMLInputElement = class {};
globalThis.HTMLButtonElement = class {};
globalThis.HTMLSelectElement = class {};
globalThis.HTMLTextAreaElement = class {};
globalThis.HTMLElement = class {};
globalThis.document = {
  title: 'Fixture',
  querySelectorAll: selector => (String(selector).includes('dialog') ? [] : nodes),
  querySelector: () => null,
  getElementById: () => null,
  documentElement: {},
  activeElement: null,
  body: { innerText: 'Education', querySelectorAll: () => nodes }
};
globalThis.location = { href: 'https://fixture.test/' };
globalThis.window = {
  location: globalThis.location,
  getComputedStyle: () => ({ display: 'block', visibility: 'visible', cursor: 'pointer' }),
  HTMLInputElement: class {},
  HTMLButtonElement: class {},
  HTMLSelectElement: class {},
  HTMLTextAreaElement: class {},
  HTMLElement: class {},
  CSS: { escape: value => value },
  innerHeight: 800,
  innerWidth: 1200
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };

await import('../src/content/engine.js');
const engine = globalThis.window.__fastMcp;

test('cursor-pointer element with aria-label, CSS cursor:pointer control, and aria-checked appear in digest', () => {
  const digest = engine.snapshot({ format: 'digest' });
  const btn = digest.elements.find(e => e.name === 'Edit education Telkom University');
  const cssBtn = digest.elements.find(e => e.name === 'Expand section');
  const cb = digest.elements.find(e => e.name === 'Present');
  assert.equal(btn?.role, 'button');
  assert.equal(cssBtn?.role, 'button');
  assert.equal(cb?.role, 'checkbox');
  assert.equal(cb?.checked, true);
});

test('fillForm toggles custom ARIA checkbox via click without overwriting textContent', async () => {
  const digest = engine.snapshot({ format: 'digest' });
  const cb = digest.elements.find(e => e.name === 'Present');
  await engine.fillForm({ fields: [{ ref: cb.ref, value: false }], revision: digest.revision });
  assert.equal(ariaChecked, 'false');
  assert.equal(clicks, 1);
  assert.equal(customCheckbox.textContent, 'Present');
  await engine.fillForm({ fields: [{ ref: cb.ref, value: false }], revision: digest.revision });
  assert.equal(clicks, 1);
});

test('plain snapshot without format paginates via limit, maxChars, and offset without dropping earlier refs', () => {
  const page1 = engine.snapshot({ limit: 2, offset: 0 });
  assert.equal(page1.elements.length, 2);
  assert.equal(page1.truncated, true);
  assert.equal(page1.nextOffset, 2);
  assert.equal(page1.maxChars, 20000);
  const page2 = engine.snapshot({ limit: 2, offset: page1.nextOffset });
  assert.equal(page2.elements.length, 1);
  assert.equal(page2.truncated, false);
  assert.equal(page2.revision, page1.revision);
  const smallBudget = engine.snapshot({ maxChars: 200, offset: 0 });
  assert.equal(smallBudget.truncated, true);
  assert.ok(smallBudget.elements.length < 3);
  assert.equal(smallBudget.nextOffset, smallBudget.elements.length);
});
