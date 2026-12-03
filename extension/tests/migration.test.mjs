import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

for (const target of ['chromium', 'firefox']) {
  test(`${target} manifest uses extension-native entrypoint`, async () => {
    const manifest = JSON.parse(await readFile(resolve(root, `manifest.${target}.json`), 'utf8'));
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.background.service_worker ?? manifest.background.scripts[0], 'background.js');
    assert.equal(manifest.permissions.includes('webRequest'), true);
    assert.equal(manifest.permissions.includes('scripting'), true);
    assert.equal(manifest.permissions.includes('tabs'), true);
  });
}

test('Chromium requests debugger permission while Firefox remains debugger-free', async () => {
  const chromium = JSON.parse(await readFile(resolve(root, 'manifest.chromium.json'), 'utf8'));
  const firefox = JSON.parse(await readFile(resolve(root, 'manifest.firefox.json'), 'utf8'));
  assert.equal(chromium.permissions.includes('debugger'), true);
  assert.equal(firefox.permissions.includes('debugger'), false);
});

test('source contains Chromium CDP command dispatch and no legacy relay', async () => {
  const source = await readFile(resolve(root, 'src/background.js'), 'utf8');
  assert.match(source, /api\.debugger\.sendCommand/);
  assert.doesNotMatch(source, /CDP_METHODS/);
  assert.doesNotMatch(source, /connect\.html|playwright-mcp/i);
});
