// telemetry.js — Main-world collector for console logs, page errors, and native dialogs.
// MUST be injected with world: 'MAIN' so page JS calls hit the wrappers.
// Standalone script: no imports, no exports — safe to executeScript directly.
(() => {
  if (window.__fastMcpTelemetry) return;

  const MAX_CONSOLE = 100;
  const MAX_ERRORS = 50;
  const MAX_DIALOGS = 30;
  const MAX_TEXT = 500;

  const consoleLogs = [];
  const errors = [];
  const dialogs = [];
  const policy = { action: 'accept', promptText: '' };

  function cap(value) {
    const text = String(value ?? '');
    return text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT - 1)}…`;
  }

  function formatArg(arg) {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return arg.stack || arg.message || String(arg);
    try {
      return JSON.stringify(arg);
    } catch {
      return String(arg);
    }
  }

  function pushBounded(list, item, max) {
    list.push(item);
    while (list.length > max) list.shift();
  }

  for (const level of ['log', 'info', 'warn', 'error']) {
    try {
      const orig = console[level];
      if (typeof orig !== 'function') continue;
      console[level] = function (...args) {
        try {
          pushBounded(consoleLogs, {
            level,
            text: cap(args.map(formatArg).join(' ')),
            at: Date.now()
          }, MAX_CONSOLE);
        } catch {}
        return orig.apply(this, args);
      };
    } catch {}
  }

  try {
    window.addEventListener('error', event => {
      pushBounded(errors, {
        type: 'error',
        message: cap(event?.message ?? 'Script error'),
        filename: event?.filename ? cap(event.filename) : null,
        lineno: Number(event?.lineno) || null,
        colno: Number(event?.colno) || null,
        at: Date.now()
      }, MAX_ERRORS);
    });
    window.addEventListener('unhandledrejection', event => {
      const reason = event?.reason;
      pushBounded(errors, {
        type: 'unhandledrejection',
        message: cap(reason instanceof Error ? (reason.stack || reason.message) : formatArg(reason)),
        at: Date.now()
      }, MAX_ERRORS);
    });
  } catch {}

  try {
    window.alert = function (message) {
      pushBounded(dialogs, {
        type: 'alert',
        message: cap(message),
        result: undefined,
        at: Date.now()
      }, MAX_DIALOGS);
    };
    window.confirm = function (message) {
      const result = policy.action !== 'dismiss';
      pushBounded(dialogs, {
        type: 'confirm',
        message: cap(message),
        result,
        at: Date.now()
      }, MAX_DIALOGS);
      return result;
    };
    window.prompt = function (message, defaultValue) {
      const result = policy.action === 'dismiss'
        ? null
        : (policy.promptText !== '' ? policy.promptText : (defaultValue ?? ''));
      pushBounded(dialogs, {
        type: 'prompt',
        message: cap(message),
        defaultValue: defaultValue !== undefined ? cap(defaultValue) : null,
        result,
        at: Date.now()
      }, MAX_DIALOGS);
      return result;
    };
  } catch {}

  const api = {
    read(opts = {}) {
      if (opts?.dialogPolicy === 'accept' || opts?.dialogPolicy === 'dismiss') {
        policy.action = opts.dialogPolicy;
      }
      if (typeof opts?.promptText === 'string') {
        policy.promptText = opts.promptText;
      }
      const snapshot = {
        console: consoleLogs.slice(),
        errors: errors.slice(),
        dialogs: dialogs.slice(),
        dialogPolicy: { ...policy }
      };
      if (opts?.clear === true) {
        consoleLogs.length = 0;
        errors.length = 0;
        dialogs.length = 0;
      }
      return snapshot;
    }
  };

  Object.defineProperty(window, '__fastMcpTelemetry', { value: api, configurable: false });
})();
