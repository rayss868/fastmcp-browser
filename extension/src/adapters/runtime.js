import { browserApi, callApi, invoke } from './compatibility.js';

const baseCapabilities = {
  tabs: true,
  dom: true,
  snapshot: true,
  inventory: true,
  screenshot: 'bitmap',
  storage: true,
  cookies: true,
  upload: true,
  download: true,
  evaluate: true,
  network_observe: 'live-metadata-headers-upload',
  network_request_body: true,
  network_response_body: false,
  network_intercept: false,
  browser_debugger: false,
  cdp_scroll: false,
  os_pointer: false
};

export function createChromiumAdapter(api = browserApi()) {
  return createAdapter(api, 'chromium');
}

export function createFirefoxAdapter(api = browserApi()) {
  return createAdapter(api, 'firefox');
}

function createAdapter(api, browser) {
  const adapter = {
    browser,
    tabs: {
      query: query => invoke(api.tabs.query.bind(api.tabs), query ?? {}),
      create: (url, createProperties = {}) => invoke(api.tabs.create.bind(api.tabs), { ...createProperties, url }),
      remove: tabId => invoke(api.tabs.remove.bind(api.tabs), tabId),
      update: (tabId, updateInfo) => invoke(api.tabs.update.bind(api.tabs), tabId, updateInfo),
      get: tabId => invoke(api.tabs.get.bind(api.tabs), tabId),
      captureVisible: (windowId, options) => invoke(api.tabs.captureVisibleTab.bind(api.tabs), windowId, options),
      group: details => {
        if (typeof api.tabs.group !== 'function') {
          return Promise.reject(Object.assign(new Error('Tab groups are not supported in this browser.'), { code: 'UNSUPPORTED_CAPABILITY', retryable: false }));
        }
        return invoke(api.tabs.group.bind(api.tabs), details);
      },
      updateGroup: (groupId, properties) => {
        if (typeof api.tabGroups?.update !== 'function') {
          return Promise.reject(Object.assign(new Error('Tab groups are not supported in this browser.'), { code: 'UNSUPPORTED_CAPABILITY', retryable: false }));
        }
        return invoke(api.tabGroups.update.bind(api.tabGroups), groupId, properties);
      },
      onRemoved: api.tabs.onRemoved,
      onUpdated: api.tabs.onUpdated
    },
    scripting: {
      executeScript: details => invoke(api.scripting.executeScript.bind(api.scripting), details)
    },
    cookies: {
      getAll: details => invoke(api.cookies.getAll.bind(api.cookies), details),
      set: details => invoke(api.cookies.set.bind(api.cookies), details),
      remove: details => invoke(api.cookies.remove.bind(api.cookies), details)
    },
    storage: {
      local: {
        get: keys => invoke(api.storage.local.get.bind(api.storage.local), keys),
        set: values => invoke(api.storage.local.set.bind(api.storage.local), values),
        remove: keys => invoke(api.storage.local.remove.bind(api.storage.local), keys)
      },
      session: api.storage.session ? {
        get: keys => invoke(api.storage.session.get.bind(api.storage.session), keys),
        set: values => invoke(api.storage.session.set.bind(api.storage.session), values),
        remove: keys => invoke(api.storage.session.remove.bind(api.storage.session), keys)
      } : undefined
    },
    downloads: {
      download: details => invoke(api.downloads.download.bind(api.downloads), details)
    },
    runtime: {
      getManifest: () => api.runtime.getManifest(),
      getBrowserInfo: api.runtime.getBrowserInfo
        ? () => invoke(api.runtime.getBrowserInfo.bind(api.runtime))
        : undefined
    },
    capabilities: async () => {
      const debuggerAvailable = browser === 'chromium'
        && typeof api.debugger?.attach === 'function'
        && typeof api.permissions?.contains === 'function';
      const debuggerGranted = debuggerAvailable
        && await callApi(() => api.permissions.contains({ permissions: ['debugger'] }));
      return {
        ...baseCapabilities,
        network_response_body: typeof api.webRequest?.filterResponseData === 'function',
        browser_debugger: Boolean(debuggerGranted),
        cdp_scroll: Boolean(debuggerGranted),
        tab_groups: typeof api.tabGroups?.update === 'function' && typeof api.tabs.group === 'function'
          ? 'native'
          : 'logical'
      };
    },
    debugger: browser === 'chromium' && api.debugger && api.permissions ? {
      sendCommand: async (tabId, method, params = {}) => {
        const commandMethod = typeof method === 'string' ? method.trim() : '';
        if (!Number.isInteger(tabId) || !commandMethod || typeof params !== 'object' || params === null || Array.isArray(params)) {
          throw Object.assign(new Error('CDP command requires an integer tabId, non-empty method, and optional params object.'), { code: 'INVALID_ARGUMENT', retryable: false });
        }
        if (!(await callApi(() => api.permissions.contains({ permissions: ['debugger'] })))) {
          throw Object.assign(new Error('The required debugger permission was not granted during installation.'), { code: 'PERMISSION_DENIED', retryable: false });
        }
        const target = { tabId };
        await invoke(api.debugger.attach.bind(api.debugger), target, '1.3');
        try {
          return await invoke(api.debugger.sendCommand.bind(api.debugger), target, commandMethod, params);
        } finally {
          await invoke(api.debugger.detach.bind(api.debugger), target).catch(() => {});
        }
      }
    } : undefined
  };

  return adapter;
}
