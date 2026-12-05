import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LuaFactory } from 'wasmoon';
import type { ReaperState } from '@toneflix/studio-sync';

const script = readFileSync(new URL('../reaper/toneflix-sync.lua', import.meta.url), 'utf8');
const mock = readFileSync(new URL('./reaper-mock.lua', import.meta.url), 'utf8');

/** Runs the sync script against a REAPER stand-in, in Lua 5.4 as REAPER does. */
const reaper = async () => {
  const lua = await new LuaFactory().createEngine();

  lua.global.set('MOCK_SOURCE', mock);
  lua.global.set('SCRIPT_SOURCE', script);
  await lua.doString(`
    mock = load(MOCK_SOURCE)()
    TONEFLIX_SYNC_TEST = true
    sync = load(SCRIPT_SOURCE)()
    function send(text) sync.receive(sync.json.decode(text)) end
    function poll()
      sync.checkProject()
      sync.checkTransport()
      local out = sync.json.encode(sync.json.array(sync.outbox))
      sync.outbox = {}
      return out
    end
    function dump() return sync.json.encode(sync.snapshot()) end
  `);

  const call = (name: string, ...args: unknown[]) => (lua.global.get(name) as (...a: unknown[]) => unknown)(...args);

  return {
    lua,
    send: (message: unknown) => call('send', JSON.stringify(message)),
    poll: () => JSON.parse(call('poll') as string) as { type: string; state?: ReaperState; playing?: boolean; time?: number }[],
    project: () => JSON.parse(call('dump') as string) as ReaperState,
    run: (code: string) => lua.doString(code),
  };
};

const studio = (overrides: Partial<ReaperState> = {}): ReaperState => ({
  bpm: 96,
  tracks: [
    { id: 'drums', name: 'Drums', color: '#4f9cf9', mute: false, solo: false, volume: 0.8, pan: -0.25, automation: { volume: [{ time: 0, value: 1 }, { time: 4, value: 0.5 }] } },
    { id: 'vox', name: 'Vocals', mute: true, solo: false, volume: 1, pan: 0, automation: {} },
  ],
  items: [{ id: 'c1', track: 'drums', file: '/media/drums.wav', start: 2, length: 8, offset: 0.5, gain: 0.7, fadeIn: 0.1, fadeOut: 0.2, name: 'Drums' }],
  ...overrides,
});

test('the studio\'s project becomes tracks, items and envelopes in REAPER', async () => {
  const r = await reaper();

  r.send({ type: 'reaper:state', state: studio() });

  const project = r.project();

  assert.equal(project.bpm, 96);
  assert.deepEqual(
    project.tracks.map((t) => [t.id, t.name, t.color, t.mute, t.volume, t.pan]),
    [
      ['drums', 'Drums', '#4f9cf9', false, 0.8, -0.25],
      ['vox', 'Vocals', undefined, true, 1, 0],
    ],
  );
  assert.deepEqual(project.tracks[0]!.automation, { volume: [{ time: 0, value: 1 }, { time: 4, value: 0.5 }] });
  assert.deepEqual(project.items, [{ id: 'c1', track: 'drums', file: '/media/drums.wav', start: 2, length: 8, offset: 0.5, gain: 0.7, fadeIn: 0.1, fadeOut: 0.2, name: 'Drums' }]);

  // REAPER's pan envelope runs the other way round
  r.send({ type: 'reaper:state', state: studio({ tracks: [{ ...studio().tracks[0]!, automation: { pan: [{ time: 1, value: 0.5 }] } }, studio().tracks[1]!] }) });
  await r.run(`assert(mock.project.tracks[1].envs.Pan.points[1].value == -0.5)`);
});

test('edits made in REAPER go to the studio, with ids for new tracks and items', async () => {
  const r = await reaper();

  r.send({ type: 'reaper:state', state: studio() });
  r.poll();

  await r.run(`
    mock.addTrack('Guitar', '/home/me/guitar.wav')
    mock.project.tracks[1].items[1].info.D_POSITION = 3
  `);

  const [message] = r.poll();
  const state = message!.state!;

  assert.equal(message!.type, 'reaper:state');
  assert.equal(state.items.find((i) => i.id === 'c1')!.start, 3);

  const guitar = state.tracks.find((t) => t.name === 'Guitar')!;

  assert.match(guitar.id, /^r/);
  assert.deepEqual(
    state.items.filter((i) => i.track === guitar.id).map((i) => [i.file, i.start, i.length]),
    [['/home/me/guitar.wav', 1, 4]],
  );

  // Nothing changed since: nothing is sent
  assert.deepEqual(r.poll(), []);
});

test('only what the studio had and removed is removed; REAPER edits made meanwhile stay', async () => {
  const r = await reaper();

  r.send({ type: 'reaper:state', state: studio() });
  await r.run(`mock.addTrack('Keys')`);

  // The studio removes its vocals, not knowing about Keys yet
  r.send({ type: 'reaper:state', state: studio({ tracks: [studio().tracks[0]!] }) });

  assert.deepEqual(
    r.project().tracks.map((t) => t.name),
    ['Drums', 'Keys'],
  );
});

test('only fields the studio changed are written, so REAPER edits to others survive', async () => {
  const r = await reaper();

  r.send({ type: 'reaper:state', state: studio() });
  await r.run(`mock.project.tracks[1].info.D_VOL = 0.3`);

  // The studio renames the track; its old volume does not overwrite REAPER's
  r.send({ type: 'reaper:state', state: studio({ tracks: [{ ...studio().tracks[0]!, name: 'Beat' }, studio().tracks[1]!] }) });

  const drums = r.project().tracks[0]!;

  assert.equal(drums.name, 'Beat');
  assert.equal(drums.volume, 0.3);
});

test('a new studio session starts over, so nothing it never had is removed', async () => {
  const r = await reaper();

  r.send({ type: 'reaper:state', state: studio() });
  r.send({ type: 'reaper:hello' });
  r.send({ type: 'reaper:state', state: { bpm: 96, tracks: [], items: [] } });

  assert.equal(r.project().tracks.length, 2);
});

test('play, stop and jumps go both ways', async () => {
  const r = await reaper();

  r.poll();
  r.send({ type: 'reaper:transport', playing: true, time: 4 });
  await r.run(`assert(mock.project.playing and mock.project.cursor == 4)`);

  // The change that came from the studio is not sent back
  assert.deepEqual(r.poll().filter((m) => m.type === 'reaper:transport'), []);

  await r.run(`mock.project.playing = false; mock.project.cursor = 9`);
  assert.deepEqual(r.poll().filter((m) => m.type === 'reaper:transport'), [{ type: 'reaper:transport', playing: false, time: 9 }]);
});

test('MIDI items stay in REAPER', async () => {
  const r = await reaper();

  await r.run(`
    local track = mock.addTrack('Synth', '/x.mid')
    track.items[1].takes[1].midi = true
  `);

  assert.deepEqual(r.project().items, []);
});

test('the JSON reader and writer round-trip what the bridge sends', async () => {
  const r = await reaper();
  const value = { text: 'Quote " and \\ and \n and ü', list: [1, 2.5, -3e-7], empty: [], flag: false, nested: { a: null } };

  r.lua.global.set('INPUT', JSON.stringify(value));
  await r.run(`OUTPUT = sync.json.encode(sync.json.decode(INPUT))`);

  assert.deepEqual(JSON.parse(r.lua.global.get('OUTPUT') as string), { ...value, nested: {} });
});
