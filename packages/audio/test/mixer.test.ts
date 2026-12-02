import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mixer } from '../src/mixer.ts';

/** Web Audio nodes that remember what they are connected to. */
class FakeParam {
  value = 1;
  setTargetAtTime(value: number) {
    this.value = value;
  }
}

class FakeNode {
  readonly name: string;
  gain = new FakeParam();
  pan = new FakeParam();
  targets = new Set<FakeNode>();
  constructor(name = '') {
    this.name = name;
  }
  connect<T extends FakeNode>(target: T) {
    this.targets.add(target);

    return target;
  }
  disconnect(target?: FakeNode) {
    if (target) this.targets.delete(target);
    else this.targets.clear();
  }
}

const setup = () => {
  const context = {
    currentTime: 0,
    destination: new FakeNode('destination'),
    createGain: () => new FakeNode('gain'),
    createStereoPanner: () => new FakeNode('pan'),
  };

  return new Mixer(context as unknown as BaseAudioContext);
};

const node = (n: AudioNode) => n as unknown as FakeNode;
/** Whether sound reaches a node from another, following connections. */
const feeds = (from: FakeNode, to: FakeNode, seen = new Set<FakeNode>()): boolean =>
  from === to || (!seen.has(from) && (seen.add(from), [...from.targets].some((next) => feeds(next, to, seen))));
const silenced = (mixer: Mixer, id: string) => node(mixer.channel(id).output).gain.value === 0;

test('a bus plays into the master and tracks can play into it', () => {
  const mixer = setup();
  const drums = mixer.channel('drums');
  const bus = mixer.addBus({ name: 'Drum bus' });

  assert.deepEqual(mixer.buses, [{ id: bus.id, name: 'Drum bus' }]);
  assert.equal(mixer.channel(bus.id), mixer.channel(bus.id));
  assert.ok(feeds(node(mixer.channel(bus.id).output), node(mixer.master.input)));

  mixer.set('drums', { output: bus.id });

  assert.equal(drums.settings.output, bus.id);
  assert.ok(node(drums.output).targets.has(node(mixer.channel(bus.id).input)));
  assert.ok(!node(drums.output).targets.has(node(mixer.master.input)));

  mixer.set('drums', { output: undefined });

  assert.equal(drums.settings.output, undefined);
  assert.ok(node(drums.output).targets.has(node(mixer.master.input)));
});

test('sends tap after the fader by default and before it when pre', () => {
  const mixer = setup();
  const vox = mixer.channel('vox');
  const reverb = mixer.addBus({ name: 'Reverb' });
  const input = node(mixer.channel(reverb.id).input);

  mixer.set('vox', { sends: [{ bus: reverb.id, level: 0.5 }] });

  const [post] = [...node(vox.output).targets].filter((target) => target.targets.has(input));

  assert.ok(post);
  assert.equal(post.gain.value, 0.5);

  mixer.set('vox', { sends: [{ bus: reverb.id, level: 0.25 }] });

  assert.equal(post.gain.value, 0.25, 'a level change keeps the same send');

  mixer.set('vox', { sends: [{ bus: reverb.id, level: 0.25, pre: true }] });

  assert.ok(![...node(vox.output).targets].some((target) => target.targets.has(input)));
  assert.ok(feeds(node(vox.input), input));
  assert.deepEqual(vox.settings.sends, [{ bus: reverb.id, level: 0.25, pre: true }]);

  mixer.set('vox', { sends: [] });

  assert.ok(!feeds(node(vox.input), input));
  assert.equal(vox.settings.sends, undefined);
});

test('routes that would loop back are dropped', () => {
  const mixer = setup();
  const a = mixer.addBus().id;
  const b = mixer.addBus().id;

  mixer.set(a, { output: b });
  mixer.set(b, { output: a, sends: [{ bus: a, level: 1 }, { bus: 'missing', level: 1 }] });

  assert.equal(mixer.channel(b).settings.output, undefined);
  assert.equal(mixer.channel(b).settings.sends, undefined);
  assert.equal(mixer.canRoute('t', a), true);
  assert.equal(mixer.canRoute(a, a), false);
  assert.deepEqual(
    mixer.destinations(b).map((bus) => bus.id),
    [],
  );
  assert.deepEqual(
    mixer.destinations(a).map((bus) => bus.id),
    [b],
  );
  assert.equal(mixer.canRoute('t', 't2'), false, 'only buses take routes');
});

test('removing a bus sends its channels back to the master', () => {
  const mixer = setup();
  const bus = mixer.addBus().id;
  const removed: string[] = [];

  mixer.on('buses', (e) => removed.push(...e.removed));
  mixer.set('a', { output: bus, sends: [{ bus, level: 1 }] });
  mixer.removeBus(bus);

  assert.deepEqual(removed, [bus]);
  assert.deepEqual(mixer.channel('a').settings, { volume: 1, pan: 0, mute: false, solo: false });
  assert.ok(node(mixer.channel('a').output).targets.has(node(mixer.master.input)));
  assert.equal(mixer.isBus(bus), false);
});

test('solo keeps what plays into and out of the soloed channel', () => {
  const mixer = setup();
  const bus = mixer.addBus().id;

  mixer.set('kick', { output: bus });
  mixer.channel('snare');
  mixer.channel('vox');
  mixer.set(bus, { solo: true });

  assert.equal(silenced(mixer, 'kick'), false);
  assert.equal(silenced(mixer, bus), false);
  assert.equal(silenced(mixer, 'vox'), true);

  mixer.set(bus, { solo: false });
  mixer.set('kick', { solo: true });

  assert.equal(silenced(mixer, bus), false, 'the bus a soloed track plays into stays heard');
  assert.equal(silenced(mixer, 'snare'), true);
});

test('snapshots keep buses, outputs and sends, and restore replaces them', () => {
  const mixer = setup();
  const drums = mixer.addBus({ name: 'Drums', color: '#f00' }).id;
  const verb = mixer.addBus({ name: 'Verb' }).id;

  mixer.set('kick', { output: drums, volume: 0.5 });
  mixer.set(drums, { sends: [{ bus: verb, level: 0.3 }] });

  const snapshot = mixer.snapshot();
  const copy = setup();

  copy.addBus({ name: 'Old' });
  copy.restore(snapshot);

  assert.deepEqual(copy.snapshot(), snapshot);
  assert.deepEqual(
    copy.buses.map((bus) => bus.name),
    ['Drums', 'Verb'],
  );
  assert.ok(feeds(node(copy.channel('kick').output), node(copy.channel(verb).input)));

  copy.restore({});

  assert.deepEqual(copy.buses, []);
  assert.equal(copy.channel('kick').settings.output, undefined);
});

test('sync keeps buses', () => {
  const mixer = setup();
  const bus = mixer.addBus().id;

  mixer.channel('a');
  mixer.sync([]);

  assert.equal(mixer.isBus(bus), true);
  assert.deepEqual(Object.keys(mixer.snapshot().tracks), []);
});
