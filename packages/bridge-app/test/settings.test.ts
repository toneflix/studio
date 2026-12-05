import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BRIDGE_PORT } from '@toneflix/studio-sync';
import { SettingsFile } from '../src/settings.ts';

const folder = (t: { after: (fn: () => void) => void }) => {
  const dir = mkdtempSync(join(tmpdir(), 'tfs-bridge-app-'));

  t.after(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
};

test('a first run writes the defaults', (t) => {
  const path = join(folder(t), 'settings.json');
  const settings = new SettingsFile(path);

  assert.deepEqual(settings.value, { port: BRIDGE_PORT, origins: [], reaper: true });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), settings.value);
});

test('changes are saved, and hand edits are read back', (t) => {
  const path = join(folder(t), 'settings.json');
  const settings = new SettingsFile(path);

  settings.update({ reaper: false });
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).reaper, false);
  assert.equal(settings.reload(), false);

  writeFileSync(path, JSON.stringify({ origins: ['https://studio.example.com'], reaper: false }));
  assert.equal(settings.reload(), true);
  assert.deepEqual(settings.value.origins, ['https://studio.example.com']);
});

test('broken values fall back to the defaults', (t) => {
  const path = join(folder(t), 'settings.json');

  writeFileSync(path, JSON.stringify({ port: 'nope', origins: 'https://x.example' }));

  const settings = new SettingsFile(path);

  assert.equal(settings.value.port, BRIDGE_PORT);
  assert.deepEqual(settings.value.origins, []);

  writeFileSync(path, '{ not json');
  settings.reload();
  assert.equal(settings.value.reaper, true);
});
