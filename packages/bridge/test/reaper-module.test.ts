import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { FromBridge } from '@toneflix/studio-sync';
import type { BridgePeer } from '../src/bridge.ts';
import { installReaperScript, REAPER_SCRIPT, ReaperModule, reaperResourcePath } from '../src/reaper.ts';

const page = () => {
  const got: FromBridge[] = [];
  const binary: [Record<string, unknown>, Uint8Array][] = [];
  const peer: BridgePeer = { id: 1, send: (m) => void got.push(m), sendBinary: (h, d) => void binary.push([h, d]) };

  return { peer, got, binary };
};

const inbox = (dir: string) =>
  readdirSync(join(dir, 'in'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, 'in', name), 'utf8')));

test('REAPER\'s resource folder is found on each system', () => {
  assert.equal(reaperResourcePath('darwin', {}, '/Users/me'), '/Users/me/Library/Application Support/REAPER');
  assert.equal(reaperResourcePath('win32', { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'C:\\Users\\me').replaceAll('\\', '/'), 'C:/Users/me/AppData/Roaming/REAPER');
  assert.equal(reaperResourcePath('linux', {}, '/home/me'), '/home/me/.config/REAPER');
});

test('the sync script is copied into REAPER\'s Scripts folder', (t) => {
  const resources = mkdtempSync(join(tmpdir(), 'tfs-reaper-'));

  t.after(() => rmSync(resources, { recursive: true, force: true }));

  const target = installReaperScript(resources);

  assert.equal(target, join(resources, 'Scripts', 'Toneflix Studio', 'toneflix-sync.lua'));
  assert.equal(readFileSync(target, 'utf8'), readFileSync(REAPER_SCRIPT, 'utf8'));
});

test('messages pass between pages and the script through the shared folder', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tfs-reaper-'));
  const reaper = new ReaperModule({ dir, interval: 1e6 });

  t.after(() => {
    reaper.close();
    rmSync(dir, { recursive: true });
  });
  const { peer, got, binary } = page();

  reaper.receive(peer, { type: 'reaper:enable', enabled: true });
  assert.deepEqual(got.shift(), { type: 'reaper:status', connected: false, project: undefined });

  // The script starts and says it is alive
  writeFileSync(join(dir, 'alive.json'), JSON.stringify({ version: '1', project: 'Song.rpp' }));
  writeFileSync(join(dir, 'out', '0001-000001.json'), JSON.stringify({ type: 'reaper:hello', version: '1' }));
  const state = { bpm: 120, tracks: [], items: [{ id: 'r1', track: 't', file: join(dir, 'take.wav'), start: 0, length: 1, offset: 0, gain: 1, fadeIn: 0, fadeOut: 0 }] };

  writeFileSync(join(dir, 'out', '0002-000002.json'), JSON.stringify({ type: 'reaper:state', state }));
  reaper.poll();

  assert.deepEqual(got.splice(0), [
    { type: 'reaper:status', connected: true, project: 'Song.rpp', started: true },
    { type: 'reaper:state', state },
  ]);
  assert.deepEqual(readdirSync(join(dir, 'out')), []);

  // Pages' messages reach the script in order
  reaper.receive(peer, { type: 'reaper:transport', playing: true, time: 2 });
  assert.deepEqual(inbox(dir), [{ type: 'reaper:hello' }, { type: 'reaper:transport', playing: true, time: 2 }]);

  // Audio from the studio is saved where REAPER can open it
  reaper.receiveBinary(peer, { service: 'reaper', kind: 'audio', source: 'library:kick.wav', extension: 'wav' }, new Uint8Array([1, 2, 3]));
  const saved = got.pop() as Extract<FromBridge, { type: 'reaper:saved' }>;

  assert.equal(saved.source, 'library:kick.wav');
  assert.match(saved.file, /media[/\\]kick-[0-9a-f]{10}\.wav$/);
  assert.deepEqual([...readFileSync(saved.file)], [1, 2, 3]);

  // Pages may read only files REAPER's project uses
  writeFileSync(join(dir, 'take.wav'), 'RIFF');
  reaper.receive(peer, { type: 'reaper:file', file: join(dir, 'take.wav') });
  reaper.receive(peer, { type: 'reaper:file', file: '/etc/passwd' });
  assert.equal(binary.length, 1);
  assert.equal(String(Buffer.from(binary[0]![1])), 'RIFF');
  assert.equal(got.pop()!.type, 'error');
});
