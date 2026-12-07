const PAGE_METHODS = new Set([
  'browser_snapshot',
  'browser_find',
  'browser_inventory',
  'browser_click',
  'browser_fill',
  'browser_type',
  'browser_press',
  'browser_select',
  'browser_fill_form',
  'browser_wait',
  'browser_wait_for',
  'browser_scroll',
  'browser_pointer_move',
  'browser_pointer_click',
  'browser_pointer_drag',
  'browser_act',
  'browser_evaluate',
  'browser_inspect',
  'browser_workspace_info',
  'browser_workspace_select',
  'browser_workspace_write',
  'browser_workspace_read',
  'browser_state'
]);

const TAB_METHODS = new Set([
  'browser_close',
  'browser_focus',
  'browser_reload',
  'browser_back',
  'browser_forward',
  'browser_screenshot',
  'browser_image',
  'browser_cookies',
  'browser_storage',
  'browser_download',
  'browser_upload',
  'browser_network',
  'browser_cdp'
]);

const BROWSER_METHODS = new Set([
  'browser_connect',
  'browser_status',
  'browser_extensions',
  'browser_tabs',
  'browser_open',
  'browser_disconnect',
  'browser_network',
  ...PAGE_METHODS,
  ...TAB_METHODS
]);

function routerError(message, code = 'INVALID_ARGUMENT', retryable = false) {
  return Object.assign(new Error(message), { code, retryable });
}

function cancellationError() {
  return routerError('Browser command was cancelled.', 'ACTION_TIMEOUT', true);
}

function tabIdOf(value) {
  return Number.isInteger(value) ? value : Number(value);
}

function rememberTabs(authorizedTabs, value) {
  if (!Array.isArray(value)) return;
  for (const tab of value) {
    const tabId = tabIdOf(tab?.id);
    if (Number.isInteger(tabId)) authorizedTabs.add(tabId);
  }
}

function summarizeTab(tab) {
  return {
    active: tab.active,
    groupId: tab.groupId,
    id: tab.id,
    title: typeof tab.title === 'string' ? tab.title.slice(0, 100) : tab.title,
    url: typeof tab.url === 'string' ? tab.url.slice(0, 200) : tab.url,
    windowId: tab.windowId
  };
}

function summarizeTabs(result) {
  return Array.isArray(result) ? result.map(summarizeTab) : result;
}

function agentKeyOf(params) {
  return typeof params?.agent === 'string' && params.agent.trim() ? params.agent.trim() : 'default';
}

export function createCommandRouter({ execute, capabilities = {}, resolveTabId, network = () => [] }) {
  const authorizedTabs = new Set();
  const agentTabs = new Map();

  function syncUnion() {
    authorizedTabs.clear();
    for (const set of agentTabs.values()) {
      for (const id of set) authorizedTabs.add(id);
    }
  }

  function setForAgent(key, items) {
    const set = new Set();
    rememberTabs(set, items);
    agentTabs.set(key, set);
    syncUnion();
  }

  function addForAgent(key, items) {
    let set = agentTabs.get(key);
    if (!set) {
      set = new Set();
      agentTabs.set(key, set);
    }
    rememberTabs(set, items);
    syncUnion();
  }

  function deleteTab(tabId) {
    if (!Number.isInteger(tabId)) return;
    for (const set of agentTabs.values()) set.delete(tabId);
    syncUnion();
  }

  return {
    authorizedTabs,

    async handle(method, params = {}, context = { source: 'transport' }) {
      if (context.source !== 'transport') {
        throw routerError(
          'Page-originated messages cannot invoke privileged browser methods.',
          'PERMISSION_DENIED'
        );
      }

      if (context.signal?.aborted) throw cancellationError();

      if (method === 'browser_upload' && capabilities.upload === false) {
        throw routerError('File upload is unsupported by the extension-only MVP.', 'UNSUPPORTED_CAPABILITY');
      }

      if ((PAGE_METHODS.has(method) || TAB_METHODS.has(method)) && !Number.isInteger(tabIdOf(params.tabId)) && resolveTabId) {
        const resolved = await resolveTabId(params);
        if (Number.isInteger(tabIdOf(resolved))) {
          params = { ...params, tabId: tabIdOf(resolved) };
          authorizedTabs.add(tabIdOf(resolved));
        }
      }

      const key = agentKeyOf(params);
      if (PAGE_METHODS.has(method) || TAB_METHODS.has(method)) {
        const tabId = tabIdOf(params.tabId);
        if (!Number.isInteger(tabId)) {
          throw routerError('tabId is required.', 'INVALID_ARGUMENT');
        }
        const scoped = key !== 'default' ? agentTabs.get(key) : null;
        const allowed = scoped ? scoped.has(tabId) : authorizedTabs.has(tabId);
        if (!allowed) {
          throw routerError(
            `Tab ${tabId} is not authorized for this session. Call browser_tabs to list and authorize tabs.`,
            'PERMISSION_DENIED'
          );
        }
      }

      if (!BROWSER_METHODS.has(method)) {
        throw routerError(`Unsupported browser method: ${method}`, 'UNSUPPORTED_CAPABILITY');
      }

      const result = method === 'browser_network'
        ? network(tabIdOf(params.tabId), params.limit)
        : await execute(method, params, context);

      if (context.signal?.aborted) throw cancellationError();

      if (method === 'browser_tabs') {
        // browser_tabs returns this agent's group membership, so replace only
        // this agent's set without revoking tabs owned by other agents.
        setForAgent(key, result);
      }
      if (method === 'browser_open') addForAgent(key, [result]);
      if (method === 'browser_close') deleteTab(tabIdOf(params.tabId));

      if (method === 'browser_tabs' && params.full !== true) return summarizeTabs(result);
      return result;
    },

    adopt(tabIds, agent) {
      // The group is the source of truth for that agent: replace only its set
      // so tabs no longer in the group are revoked without touching other agents.
      setForAgent(agentKeyOf({ agent }), (Array.isArray(tabIds) ? tabIds : [tabIds]).map(value => ({ id: value })));
    },

    revoke(tabId) {
      deleteTab(tabIdOf(tabId));
    },

    clear(agent) {
      if (agent !== undefined) {
        agentTabs.delete(agentKeyOf({ agent }));
        syncUnion();
        return;
      }
      agentTabs.clear();
      authorizedTabs.clear();
    }
  };
}

export const routerMethods = {
  page: [...PAGE_METHODS],
  tabs: [...TAB_METHODS]
};
