import type { ChannelSettings, Send } from '@toneflix/studio-audio';
import { type AutomationParam, type AutomationPoint, type Clip, Grid, makeClip, makeNoteClip, type Marker, type Note, type TempoChange, type Track } from '@toneflix/studio-core';
import type { ImportedProject } from './dawproject.ts';
import { child, children, descendants, numberAttr, parseXml, path, type XmlElement } from './xml.ts';

/** Ableton writes the value an envelope has before the song starts at this time. */
const BEFORE_START = -63072000;

/** Sends at or below -70 dB are off. */
const SILENT_SEND = 0.000316228;

/** The `Value` of a child element, like `<Name Value="Bass"/>`. */
const valueOf = (element: XmlElement | undefined, ...names: string[]) => path(element, ...names)?.attrs.Value;

const numberOf = (element: XmlElement | undefined, names: string[], fallback = 0) => {
  const raw = valueOf(element, ...names);
  const parsed = raw === undefined ? NaN : Number(raw);

  return Number.isFinite(parsed) ? parsed : fallback;
};

/** A time signature as Ableton stores it: the numerator less one, plus 99 for each doubling of the denominator. */
const unpackMeter = (value: number): [number, number] => [(value % 99) + 1, 2 ** Math.floor(value / 99)];

const baseName = (filePath: string) =>
  filePath
    .split(/[\\/]/)
    .pop()!
    .replace(/\.[^.]+$/, '') || 'audio';

/** Where a time in a warped clip's beats falls in its audio, in seconds, between and past the warp markers. */
const warp = (markers: [number, number][], beat: number, bpm: number) => {
  if (!markers.length) return (beat * 60) / bpm;
  if (markers.length === 1) return markers[0]![1] + ((beat - markers[0]![0]) * 60) / bpm;

  let i = markers.findIndex(([at]) => at > beat);

  if (i < 0) i = markers.length - 1;
  if (i === 0) i = 1;

  const [b0, s0] = markers[i - 1]!;
  const [b1, s1] = markers[i]!;

  return b1 === b0 ? s0 : s0 + ((beat - b0) * (s1 - s0)) / (b1 - b0);
};

/** The file an audio clip plays: its path relative to the set, or the absolute one. */
const fileOf = (clip: XmlElement) => {
  const ref = path(clip, 'SampleRef', 'FileRef');
  const relative = valueOf(ref, 'RelativePath');

  if (relative) return relative;

  // Live 9 and earlier split the path into folders and a name
  const folders = children(child(ref, 'RelativePath'), 'RelativePathElement').map((element) => element.attrs.Dir ?? '');
  const name = valueOf(ref, 'Name');

  if (name) return [...folders, name].filter(Boolean).join('/');

  return valueOf(ref, 'Path');
};

/** The point values of each envelope, by the automation target it drives. */
const envelopesOf = (element: XmlElement) => {
  const envelopes = new Map<string, { time: number; value: number }[]>();

  for (const envelope of children(path(element, 'AutomationEnvelopes', 'Envelopes'), 'AutomationEnvelope')) {
    const target = valueOf(envelope, 'EnvelopeTarget', 'PointeeId');
    if (!target) continue;

    const events = (path(envelope, 'Automation', 'Events')?.children ?? []).map((event) => ({
      time: numberAttr(event, 'Time'),
      value: event.attrs.Value === 'true' ? 1 : event.attrs.Value === 'false' ? 0 : numberAttr(event, 'Value'),
    }));

    envelopes.set(target, events);
  }

  return envelopes;
};

/** The arrangement clips of a track, wherever its sequencer keeps them. */
const arrangementClips = (track: XmlElement) => {
  const sequencer = path(track, 'DeviceChain', 'MainSequencer');

  return (sequencer?.children ?? []).flatMap((holder) => path(holder, 'ArrangerAutomation', 'Events')?.children ?? []).filter((clip) => clip.name === 'AudioClip' || clip.name === 'MidiClip');
};

/**
 * Read an Ableton Live set's XML (an .als file, unzipped with `gunzip`). Gives the
 * timeline state, the tempo and meter at the start, the mixer with return and group
 * tracks as buses, and for each source the file the set names. Arrangement clips are
 * read; session clips, devices and clip envelopes stay behind. Warped audio plays at
 * its own speed from where the clip starts.
 */
export const fromAbleton = (xml: string): ImportedProject => {
  const root = parseXml(xml);
  const set = child(root, 'LiveSet');
  if (root.name !== 'Ableton' || !set) throw new Error('Not an Ableton Live set');

  const master = child(set, 'MainTrack') ?? child(set, 'MasterTrack');
  const masterMixer = path(master, 'DeviceChain', 'Mixer');
  const masterEnvelopes = master ? envelopesOf(master) : new Map<string, { time: number; value: number }[]>();
  const tempoTarget = path(masterMixer, 'Tempo', 'AutomationTarget')?.attrs.Id;
  const meterTarget = path(masterMixer, 'TimeSignature', 'AutomationTarget')?.attrs.Id;
  const tempoEvents = (tempoTarget && masterEnvelopes.get(tempoTarget)) || [];
  const meterEvents = (meterTarget && masterEnvelopes.get(meterTarget)) || [];
  const bpm = startValue(tempoEvents) ?? numberOf(masterMixer, ['Tempo', 'Manual'], 120);
  const meter = unpackMeter(startValue(meterEvents) ?? numberOf(masterMixer, ['TimeSignature', 'Manual'], 201));

  const tempo = readTempo(bpm, meter, tempoEvents, meterEvents);
  const grid = new Grid({ bpm, meter });

  grid.setTempo(tempo);

  /** Seconds at a beat of the arrangement. */
  const at = (beat: number) => Math.round(grid.timeAtQuarters(beat) * 1e9) / 1e9;

  const settingsOf = (mixer: XmlElement | undefined): Partial<ChannelSettings> => ({
    volume: numberOf(mixer, ['Volume', 'Manual'], 1),
    pan: numberOf(mixer, ['Pan', 'Manual'], 0),
    mute: valueOf(mixer, 'Speaker', 'Manual') === 'false',
    solo: valueOf(mixer, 'SoloSink') === 'true' || valueOf(mixer, 'Solo') === 'true',
  });

  const mixer: ImportedProject['mixer'] = { master: settingsOf(masterMixer), tracks: {}, buses: [] };
  const tracks: Track[] = [];
  const clips: Clip[] = [];
  const files: Record<string, string> = {};
  const sourceOf = new Map<string, string>();
  const groups = new Map<string, string>();
  const elements = child(set, 'Tracks')?.children ?? [];
  const returns = elements.filter((element) => element.name === 'ReturnTrack');

  const sourceId = (filePath: string) => {
    let found = sourceOf.get(filePath);

    if (!found) {
      const base = baseName(filePath);
      let n = 1;

      found = base;
      while (files[found]) found = `${base}-${++n}`;
      sourceOf.set(filePath, found);
      files[found] = filePath;
    }

    return found;
  };

  const nameOf = (element: XmlElement, fallback: string) => valueOf(element, 'Name', 'UserName') || valueOf(element, 'Name', 'EffectiveName') || fallback;

  // Return tracks and groups become buses, so tracks can play and send into them
  returns.forEach((element, index) => {
    const id = `bus${mixer.buses.length + 1}`;

    groups.set(`return:${index}`, id);
    mixer.buses.push({ id, name: nameOf(element, `Return ${index + 1}`), settings: settingsOf(path(element, 'DeviceChain', 'Mixer')) });
  });

  for (const element of elements.filter((e) => e.name === 'GroupTrack')) {
    const id = `bus${mixer.buses.length + 1}`;

    groups.set(element.attrs.Id ?? id, id);
    mixer.buses.push({ id, name: nameOf(element, `Group ${mixer.buses.length + 1}`), settings: settingsOf(path(element, 'DeviceChain', 'Mixer')) });
  }

  const route = (element: XmlElement, settings: Partial<ChannelSettings>) => {
    const group = valueOf(element, 'TrackGroupId');
    const output = group && group !== '-1' ? groups.get(group) : undefined;
    const sends = children(path(element, 'DeviceChain', 'Mixer', 'Sends'), 'TrackSendHolder').flatMap((holder, index): Send[] => {
      const bus = groups.get(`return:${index}`);
      const level = numberOf(holder, ['Send', 'Manual']);

      return bus && level > SILENT_SEND && valueOf(holder, 'Active') !== 'false' ? [{ bus, level }] : [];
    });

    if (output) settings.output = output;
    if (sends.length) settings.sends = sends;
  };

  for (const element of elements) {
    if (element.name === 'GroupTrack') {
      const bus = mixer.buses.find((b) => b.id === groups.get(element.attrs.Id ?? ''));

      if (bus) route(element, bus.settings);
    }

    if (element.name !== 'AudioTrack' && element.name !== 'MidiTrack') continue;

    const id = `t${tracks.length + 1}`;
    const trackMixer = path(element, 'DeviceChain', 'Mixer');
    const settings = settingsOf(trackMixer);
    const envelopes = envelopesOf(element);
    const automation: Partial<Record<AutomationParam, AutomationPoint[]>> = {};
    const isMidi = element.name === 'MidiTrack';
    const drums = isMidi && [...descendants(element)].some((node) => node.name === 'DrumGroupDevice');

    route(element, settings);

    for (const param of ['volume', 'pan'] as const) {
      const target = path(trackMixer, param === 'volume' ? 'Volume' : 'Pan', 'AutomationTarget')?.attrs.Id;
      const points = (target && envelopes.get(target)?.filter((event) => event.time > BEFORE_START / 2)) || [];

      if (points.length) automation[param] = points.map((event) => ({ time: at(event.time), value: event.value }));
    }

    tracks.push({
      id,
      name: nameOf(element, `${isMidi ? 'MIDI' : 'Audio'} ${tracks.length + 1}`),
      ...(Object.keys(automation).length && { automation }),
      ...(isMidi && { instrument: { id: drums ? 'drums' : 'synth' } }),
    });
    mixer.tracks[id] = settings;

    for (const clip of arrangementClips(element)) {
      if (valueOf(clip, 'Disabled') === 'true') continue;

      const startBeat = numberOf(clip, ['CurrentStart'], numberAttr(clip, 'Time'));
      const endBeat = numberOf(clip, ['CurrentEnd'], startBeat);
      const start = at(startBeat);
      const duration = Math.max(0, at(endBeat) - start);
      const loop = child(clip, 'Loop');
      const loopStart = numberOf(loop, ['LoopStart']);
      const loopEnd = numberOf(loop, ['LoopEnd'], loopStart);
      const contentStart = loopStart + numberOf(loop, ['StartRelative']);
      const looped = valueOf(loop, 'LoopOn') === 'true';
      const name = valueOf(clip, 'Name') || undefined;

      if (clip.name === 'MidiClip') {
        const notes = readNotes(clip, contentStart, endBeat - startBeat, looped ? [loopStart, loopEnd] : undefined)
          .map((note): Note => {
            const noteStart = at(startBeat + note.beat) - start;

            return {
              pitch: note.pitch,
              start: Math.round(noteStart * 1e9) / 1e9,
              duration: Math.round(Math.max(0.01, at(startBeat + note.beat + note.length) - start - noteStart) * 1e9) / 1e9,
              velocity: note.velocity,
            };
          })
          .sort((a, b) => a.start - b.start || a.pitch - b.pitch);

        clips.push(makeNoteClip({ track: id, start, duration, notes, ...(name && { name }) }));
        continue;
      }

      const file = fileOf(clip);
      if (!file) continue;

      const warped = valueOf(clip, 'IsWarped') !== 'false';
      const markers = children(child(clip, 'WarpMarkers'), 'WarpMarker')
        .map((marker): [number, number] => [numberAttr(marker, 'BeatTime'), numberAttr(marker, 'SecTime')])
        .sort((a, b) => a[0] - b[0]);
      // Warped clips count their content in beats; unwarped ones in seconds
      const offset = warped ? warp(markers, contentStart, grid.sectionAt(start).bpm) : contentStart;
      const fade = (names: string[]) => {
        const length = numberOf(clip, names);

        return warped ? Math.max(0, at(startBeat + length) - start) : length;
      };

      clips.push(
        makeClip({
          track: id,
          source: sourceId(file),
          start,
          duration,
          offset: Math.max(0, offset),
          gain: numberOf(clip, ['SampleVolume'], 1),
          fadeIn: fade(['Fades', 'FadeInLength']),
          fadeOut: fade(['Fades', 'FadeOutLength']),
          ...(name && { name }),
        }),
      );
    }
  }

  const markers: Marker[] = children(path(set, 'Locators', 'Locators'), 'Locator').map((locator, i) => ({
    id: `m${i + 1}`,
    time: at(numberOf(locator, ['Time'])),
    name: valueOf(locator, 'Name') || `Marker ${i + 1}`,
  }));

  const creator = root.attrs.Creator;

  return {
    state: { tracks, clips, markers: markers.sort((a, b) => a.time - b.time), tempo },
    bpm,
    meter,
    mixer,
    files,
    ...(creator && { application: creator }),
  };
};

/** The value an envelope has at the first beat, if it sets one. */
const startValue = (events: { time: number; value: number }[]) => events.filter((event) => event.time <= 0).at(-1)?.value;

/** A MIDI clip's notes in beats from the clip's start, its loop played out for as long as the clip runs. */
const readNotes = (clip: XmlElement, contentStart: number, length: number, loop?: [number, number]) => {
  const raw: { beat: number; length: number; pitch: number; velocity: number }[] = [];

  for (const keyTrack of children(path(clip, 'Notes', 'KeyTracks'), 'KeyTrack')) {
    const pitch = numberOf(keyTrack, ['MidiKey'], 60);

    for (const event of children(child(keyTrack, 'Notes'), 'MidiNoteEvent')) {
      if (event.attrs.IsEnabled === 'false') continue;

      raw.push({ beat: numberAttr(event, 'Time'), length: numberAttr(event, 'Duration'), pitch, velocity: Math.min(1, Math.max(0, numberAttr(event, 'Velocity', 100) / 127)) });
    }
  }

  const notes: typeof raw = [];
  const keep = (note: (typeof raw)[number], shift: number) => {
    const beat = note.beat - contentStart + shift;

    if (beat >= -1e-9 && beat < length) notes.push({ ...note, beat: Math.max(0, beat) });
  };

  if (!loop || loop[1] <= loop[0]) {
    for (const note of raw) keep(note, 0);

    return notes;
  }

  const [loopStart, loopEnd] = loop;
  const span = loopEnd - loopStart;

  // The first pass runs from the start marker to the loop end, then the loop repeats
  for (const note of raw) if (note.beat < loopEnd) keep(note, 0);
  for (let shift = span; loopStart + shift - contentStart < length && shift <= 4096 * span; shift += span) {
    for (const note of raw) if (note.beat >= loopStart && note.beat < loopEnd) keep(note, shift);
  }

  return notes;
};

/** Tempo and meter changes from the master track's envelopes, in seconds. */
const readTempo = (bpm: number, meter: [number, number], tempoEvents: { time: number; value: number }[], meterEvents: { time: number; value: number }[]) => {
  const events = new Map<number, { bpm?: number; meter?: [number, number] }>();

  for (const event of tempoEvents) if (event.time > 0) events.set(event.time, { ...events.get(event.time), bpm: event.value });
  for (const event of meterEvents) if (event.time > 0) events.set(event.time, { ...events.get(event.time), meter: unpackMeter(event.value) });

  const grid = new Grid({ bpm, meter });
  const changes: TempoChange[] = [];
  let current = { bpm, meter };

  for (const [beat, change] of [...events].sort((a, b) => a[0] - b[0])) {
    const next = { bpm: change.bpm ?? current.bpm, meter: change.meter ?? current.meter };
    const meterChanged = next.meter.join('/') !== current.meter.join('/');

    if (next.bpm === current.bpm && !meterChanged) continue;

    changes.push({ id: `tc${changes.length + 1}`, time: Math.round(grid.timeAtQuarters(beat) * 1e9) / 1e9, bpm: next.bpm, ...(meterChanged && { meter: next.meter }) });
    grid.setTempo(changes);
    current = next;
  }

  return changes;
};

/** Unzip a gzip file, like an .als set. Plain XML comes back as it is. */
export const gunzip = async (data: Uint8Array) => {
  if (data[0] !== 0x1f || data[1] !== 0x8b) return new TextDecoder().decode(data);

  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));

  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
};
