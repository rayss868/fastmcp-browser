import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommandRouter, routerMethods } from '../src/router.js';

test('browser_fill_form is a page method the router authorizes and dispatches', async () => {
  assert.ok(routerMethods.page.includes('browser_fill_form'), 'browser_fill_form missing from PAGE_METHODS');
  const forwarded = [];
  const router = createCommandRouter({
    execute: async (method, params) => {
      forwarded.push({ method, params });
      if (method === 'browser_tabs') return [{ id: 5, url: 'https://example.com' }];
      return { filled: params.fields.length };
    }
  });

  await assert.rejects(
    router.handle('browser_fill_form', { tabId: 5, fields: [] }),
    error => error.code === 'PERMISSION_DENIED'
  );

  await router.handle('browser_tabs');
  const fields = [{ ref: 'e1', value: 'a@example.com' }, { ref: 'e2', value: 'secret' }];
  assert.deepEqual(
    await router.handle('browser_fill_form', { tabId: 5, revision: 2, fields, submit: 'e9' }),
    { filled: 2 }
  );
  assert.deepEqual(forwarded[1], { method: 'browser_fill_form', params: { tabId: 5, revision: 2, fields, submit: 'e9' } });
});

test('router requires an authorized tab for network observation', async () => {
  const router = createCommandRouter({ execute: async () => ({ ok: true }) });

  await assert.rejects(
    router.handle('browser_network', { tabId: 99 }),
    error => error.code === 'PERMISSION_DENIED'
  );
});

test('router rejects unknown methods without calling the executor', async () => {
  const router = createCommandRouter({ execute: async () => ({ OK: true }) });

  await assert.rejects(
    router.handle('browser_unknown', {}),
    error => error.code === 'UNSUPPORTED_CAPABILITY'
  );
});

test('router rejects an already-cancelled command', async () => {
  let executed = false;
  const router = createCommandRouter({
    execute: async () => {
      executed = true;
      return { OK: true };
    }
  });
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    router.handle('browser_tabs', {}, { source: 'transport', signal: controller.signal }),
    error => error.code === 'ACTION_TIMEOUT'
  );
  assert.equal(executed, false);
});

test('router authorizes tabs discovered through browser_tabs', async () => {
  const calls = [];
  const router = createCommandRouter({
    execute: async (method, params) => {
      calls.push({ method, params });
      if (method === 'browser_tabs') return [{ id: 7, url: 'https://example.com' }];
      return { OK: true };
    }
  });

  await router.handle('browser_tabs');
  assert.deepEqual(await router.handle('browser_snapshot', { tabId: 7, revision: 1 }), { OK: true });
  assert.equal(calls.length, 2);
});

test('router rejects unauthorized tab access', async () => {
  const router = createCommandRouter({ execute: async () => ({ OK: true }) });

  await assert.rejects(
    router.handle('browser_click', { tabId: 99, ref: 'e1', revision: 1 }),
    error => error.code === 'PERMISSION_DENIED'
  );
});

test('router forgets a closed tab', async () => {
  const router = createCommandRouter({
    execute: async (method, params) => {
      if (method === 'browser_tabs') return [{ id: 7 }];
      return { method, params };
    }
  });

  await router.handle('browser_tabs');
  await router.handle('browser_close', { tabId: 7 });
  await assert.rejects(
    router.handle('browser_snapshot', { tabId: 7, revision: 1 }),
    error => error.code === 'PERMISSION_DENIED'
  );
});

test('router denies page-originated privileged messages', async () => {
  const router = createCommandRouter({ execute: async () => ({ OK: true }) });

  await assert.rejects(
    router.handle('browser_tabs', {}, { source: 'page' }),
    error => error.code === 'PERMISSION_DENIED'
  );
});

test('router reports unsupported upload capability', async () => {
  const router = createCommandRouter({ execute: async () => ({ OK: true }), capabilities: { upload: false } });

  await assert.rejects(
    router.handle('browser_upload', { tabId: 1, ref: 'e1', paths: ['a.txt'] }),
    error => error.code === 'UNSUPPORTED_CAPABILITY'
  );
});

test('router authorizes browser screenshot and storage by tab', async () => {
  const router = createCommandRouter({
    execute: method => method === 'browser_tabs' ? [{ id: 7 }] : method
  });

  await router.handle('browser_tabs');
  assert.equal(await router.handle('browser_screenshot', { tabId: 7 }), 'browser_screenshot');
  assert.equal(await router.handle('browser_storage', { tabId: 7, area: 'local', action: 'get', key: 'k' }), 'browser_storage');
});

test('router summarizes browser_tabs output for token efficiency', async () => {
  const router = createCommandRouter({
    execute: async () => [{
      id: 7,
      title: 'T'.repeat(150),
      url: 'https://example.test/' + 'x'.repeat(400),
      active: true,
      windowId: 3,
      groupId: 9,
      discarded: true,
      audible: false,
      pinned: false,
      status: 'complete',
      muted: false,
      highlighted: true,
      incognito: false
    }]
  });

  const tabs = await router.handle('browser_tabs');
  assert.deepEqual(Object.keys(tabs[0]).sort(), ['active', 'groupId', 'id', 'title', 'url', 'windowId']);
  assert.equal(tabs[0].title.length, 100);
  assert.equal(tabs[0].url.length, 200);
});

test('browser_tabs keeps raw tab data when full is true', async () => {
  const raw = { id: 7, url: 'https://example.test/', discarded: true, audible: false, status: 'complete' };
  const router = createCommandRouter({ execute: async () => [raw] });

  const tabs = await router.handle('browser_tabs', { full: true });
  assert.deepEqual(tabs[0], raw);
});

test('router isolates authorized tabs per agent across concurrent browser_tabs and adopt calls', async () => {
  const byAgent = { a: [{ id: 10 }], b: [{ id: 20 }] };
  const router = createCommandRouter({
    execute: async (method, params) => {
      if (method === 'browser_tabs') return byAgent[params.agent] ?? [];
      return { method, tabId: params.tabId, agent: params.agent };
    },
    resolveTabId: async params => byAgent[params.agent]?.[0]?.id
  });

  await router.handle('browser_tabs', { agent: 'a' });
  await router.handle('browser_tabs', { agent: 'b' });

  // Agent a's tab must remain authorized after agent b listed its tabs.
  const resA = await router.handle('browser_click', { agent: 'a' });
  const resB = await router.handle('browser_click', { agent: 'b' });
  assert.equal(resA.tabId, 10);
  assert.equal(resB.tabId, 20);

  // Agent a cannot target agent b's tab.
  await assert.rejects(
    () => router.handle('browser_click', { agent: 'a', tabId: 20 }),
    error => error.code === 'PERMISSION_DENIED'
  );

  // adopt for agent b must not revoke agent a's tab.
  router.adopt([21], 'b');
  assert.equal((await router.handle('browser_click', { agent: 'a', tabId: 10 })).tabId, 10);
  assert.equal((await router.handle('browser_click', { agent: 'b', tabId: 21 })).tabId, 21);
});

test('tab permission error explains how to authorize existing tabs', async () => {
  const router = createCommandRouter({ execute: async () => ({ OK: true }) });

  await assert.rejects(
    router.handle('browser_click', { tabId: 99, ref: 'e1', revision: 1 }),
    error => error.code === 'PERMISSION_DENIED' && /browser_tabs/.test(error.message)
  );
});

test('router resolves a default session tab when tabId is omitted', async () => {
  let forwarded;
  const router = createCommandRouter({
    execute: async (method, params) => { forwarded = params; return { OK: true }; },
    resolveTabId: async () => 42
  });

  const result = await router.handle('browser_click', { ref: 'e1', revision: 1 });
  assert.deepEqual(result, { OK: true });
  assert.equal(forwarded.tabId, 42);
});

test('adopt authorizes session tabs discovered outside the router', async () => {
  let forwarded;
  const router = createCommandRouter({
    execute: async (method, params) => { forwarded = params; return { OK: true }; }
  });

  router.adopt([5, 6]);
  const result = await router.handle('browser_evaluate', { tabId: 5, expression: '1' });
  assert.deepEqual(result, { OK: true });
  assert.equal(forwarded.tabId, 5);
});

test('browser_tabs replaces authorization so tabs outside the group are revoked', async () => {
  let listing = [{ id: 7 }];
  const router = createCommandRouter({
    execute: async method => (method === 'browser_tabs' ? listing : { OK: true })
  });

  await router.handle('browser_tabs');
  assert.deepEqual(await router.handle('browser_snapshot', { tabId: 7, revision: 1 }), { OK: true });

  listing = [{ id: 8 }];
  await router.handle('browser_tabs');
  await assert.rejects(
    router.handle('browser_snapshot', { tabId: 7, revision: 1 }),
    error => error.code === 'PERMISSION_DENIED'
  );
  assert.deepEqual(await router.handle('browser_snapshot', { tabId: 8, revision: 1 }), { OK: true });
});

test('adopt replaces the authorized set instead of accumulating', async () => {
  const router = createCommandRouter({ execute: async () => ({ OK: true }) });

  router.adopt([5, 6]);
  router.adopt([9]);
  await assert.rejects(
    router.handle('browser_evaluate', { tabId: 5, expression: '1' }),
    error => error.code === 'PERMISSION_DENIED'
  );
  assert.deepEqual(await router.handle('browser_evaluate', { tabId: 9, expression: '1' }), { OK: true });
});
