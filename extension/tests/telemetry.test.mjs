import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

test('telemetry captures console logs, errors, and native dialogs with configurable policy', async () => {
  const code = await readFile(new URL('../src/content/telemetry.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const capturedConsole = [];
  const context = {
    console: {
      log: (...args) => capturedConsole.push(['log', ...args]),
      info: (...args) => capturedConsole.push(['info', ...args]),
      warn: (...args) => capturedConsole.push(['warn', ...args]),
      error: (...args) => capturedConsole.push(['error', ...args])
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    alert() {},
    confirm() { return false; },
    prompt() { return null; }
  };
  context.window = context;
  vm.runInNewContext(code, context);

  context.console.log('hello', { a: 1 });
  context.console.error('boom');
  listeners.get('error')?.({ message: 'Uncaught', filename: 'app.js', lineno: 10, colno: 2 });
  listeners.get('unhandledrejection')?.({ reason: new Error('rejected') });

  context.alert('notice');
  assert.equal(context.confirm('proceed?'), true);
  assert.equal(context.prompt('name?', 'guest'), 'guest');

  const first = context.__fastMcpTelemetry.read({ clear: true, dialogPolicy: 'dismiss', promptText: 'ignored' });
  assert.equal(first.console.length, 2);
  assert.equal(first.console[0].level, 'log');
  assert.match(first.console[0].text, /hello/);
  assert.equal(first.errors.length, 2);
  assert.equal(first.dialogs.length, 3);
  assert.deepEqual(Array.from(first.dialogs, d => `${d.type}:${String(d.result)}`), [
    'alert:undefined',
    'confirm:true',
    'prompt:guest'
  ]);

  assert.equal(context.confirm('cancel?'), false);
  assert.equal(context.prompt('name?'), null);
  const second = context.__fastMcpTelemetry.read();
  assert.equal(second.console.length, 0);
  assert.equal(second.dialogs.length, 2);
  assert.equal(second.dialogs[0].result, false);
  assert.equal(second.dialogs[1].result, null);
});
