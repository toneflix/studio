import type { BusInfo, ChannelSettings, MixerRestore, Send } from '@toneflix/studio-audio';
import {
  AUTOMATION_PARAMS,
  type AutomationParam,
  type AutomationPoint,
  type Clip,
  Grid,
  makeClip,
  makeNoteClip,
  type Marker,
  type Note,
  type TempoChange,
  type TimelineState,
  type Track,
} from '@toneflix/studio-core';
import { child, children, numberAttr, parseXml, writeXml, type XmlElement, type XmlNode } from './xml.ts';

/** What a DAWproject needs to know about a source's audio file. */
export interface AudioInfo {
  channels: number;
  sampleRate: number;
  /** Seconds */
  duration: number;
}

export interface DawProjectExportOptions {
  /** Tempo and meter at the start */
  bpm?: number;
  meter?: [number, number];
  /** Channel settings, buses, outputs and sends, as `mixer.snapshot()` gives them */
  mixer?: MixerRestore;
  /** Where a source's audio file is inside the archive; `audio/<source>.wav` by default */
  file?: (source: string) => string;
  /** A source's channels, sample rate and length */
  audio?: (source: string) => AudioInfo | undefined;
  /** A track's colour when it has none of its own, like the timeline's `colorOf` */
  colorOf?: (track: Track) => string | undefined;
  /** The app writing the project */
  application?: { name: string; version?: string };
  /** Song details for `metadata.xml` */
  metadata?: { title?: string; artist?: string; comment?: string; copyright?: string; website?: string };
}

/** A project read from another app: the timeline state, the grid, the mixer and the audio files it uses. */
export interface ImportedProject {
  state: TimelineState;
  bpm: number;
  meter: [number, number];
  mixer: Omit<MixerRestore, 'buses'> & Required<Pick<MixerRestore, 'master' | 'tracks'>> & { buses: (BusInfo & { settings: Partial<ChannelSettings> })[] };
  /** Source id to the file path written in the project */
  files: Record<string, string>;
  /** The app that wrote it */
  application?: string;
  /** Project notes or comment, if any */
  notes?: string;
}

/** General MIDI's drum channel, 10, counted from 0. */
const DRUM_CHANNEL = 9;

/** Our pan runs from -1 to 1; DAWproject's normalized pan from 0 to 1. */
const toNormalized = (pan: number) => (pan + 1) / 2;
const fromNormalized = (value: number) => value * 2 - 1;

/** Rounds away the float error that beats to seconds and back leaves. */
const tidy = (value: number) => Math.round(value * 1e9) / 1e9;

const hexColor = (color: string | undefined) => color?.match(/^#[0-9a-f]{6}/i)?.[0].toLowerCase();

/** Seconds and quarter notes along the project's tempo map. */
const beatsOf = (grid: Grid) => ({
  at: (time: number) => grid.quarters(time),
  span: (start: number, length: number) => grid.quarters(start + length) - grid.quarters(start),
});

/**
 * Write a timeline as a DAWproject, the open format Bitwig Studio, Studio One and
 * Cubase read. Gives `project.xml` and `metadata.xml`; pack them in a zip with the
 * audio files. Tracks, clips with their offsets and fades, note clips, volume and pan
 * automation, markers, tempo and meter changes, the mixer, buses, outputs and sends
 * carry over. Clip gain and the instruments and plugins stay behind.
 */
export const toDawProject = (state: TimelineState, options: DawProjectExportOptions = {}) => {
  const bpm = options.bpm ?? 120;
  const meter = options.meter ?? [4, 4];
  const file = options.file ?? ((source: string) => `audio/${source}.wav`);
  const grid = new Grid({ bpm, meter });
  let next = 0;
  const id = () => `id${next++}`;

  grid.setTempo(state.tempo);

  const beats = beatsOf(grid);
  const mixer = options.mixer ?? {};
  const tempoId = id();
  const meterId = id();
  const masterChannel = id();
  const buses = mixer.buses ?? [];
  const channelIds = new Map<string, string>(buses.map((bus) => [bus.id, id()]));
  const params = new Map<string, Record<AutomationParam, string>>();

  const channel = (key: string, settings: Partial<ChannelSettings>, role: string, channelId: string): XmlNode => {
    const ids = { volume: id(), pan: id() };
    const destination = role === 'master' ? undefined : ((settings.output && channelIds.get(settings.output)) ?? masterChannel);
    const sends = (settings.sends ?? []).filter((send) => channelIds.has(send.bus));

    params.set(key, ids);

    return {
      name: 'Channel',
      attrs: { audioChannels: 2, destination, role, solo: !!settings.solo, id: channelId },
      children: [
        { name: 'Mute', attrs: { value: !!settings.mute, id: id(), name: 'Mute' } },
        { name: 'Pan', attrs: { max: 1, min: 0, unit: 'normalized', value: toNormalized(settings.pan ?? 0), id: ids.pan, name: 'Pan' } },
        sends.length > 0 && {
          name: 'Sends',
          children: sends.map((send: Send) => ({
            name: 'Send',
            attrs: { destination: channelIds.get(send.bus), type: send.pre ? 'pre' : 'post', id: id() },
            children: [{ name: 'Volume', attrs: { max: 2, min: 0, unit: 'linear', value: send.level, id: id(), name: 'Send' } }],
          })),
        },
        { name: 'Volume', attrs: { max: 2, min: 0, unit: 'linear', value: settings.volume ?? 1, id: ids.volume, name: 'Volume' } },
      ],
    };
  };

  const trackIds = new Map(state.tracks.map((track) => [track.id, id()]));

  const tracks: XmlNode[] = state.tracks.map((track) => ({
    name: 'Track',
    attrs: {
      contentType: track.instrument ? 'notes' : 'audio',
      loaded: true,
      id: trackIds.get(track.id),
      name: track.name,
      color: hexColor(track.color ?? options.colorOf?.(track)),
    },
    children: [channel(track.id, mixer.tracks?.[track.id] ?? {}, 'regular', id())],
  }));

  const busTracks: XmlNode[] = buses.map((bus: BusInfo & { settings?: Partial<ChannelSettings> }) => ({
    name: 'Track',
    attrs: { contentType: 'audio', loaded: true, id: id(), name: bus.name, color: hexColor(bus.color) },
    children: [channel(bus.id, bus.settings ?? {}, 'effect', channelIds.get(bus.id)!)],
  }));

  const master: XmlNode = {
    name: 'Track',
    attrs: { contentType: 'audio notes', loaded: true, id: id(), name: 'Master' },
    children: [channel('', mixer.master ?? {}, 'master', masterChannel)],
  };

  const clipNode = (clip: Clip, track: Track): XmlNode => {
    const time = beats.at(clip.start);
    const duration = beats.span(clip.start, clip.duration);
    const name = clip.name ?? track.name;

    if (clip.notes) {
      const origin = clip.start - clip.offset;
      const playStart = beats.span(origin, clip.offset);
      const channelNumber = track.instrument?.id === 'drums' ? DRUM_CHANNEL : 0;

      return {
        name: 'Clip',
        attrs: { time, duration, playStart, name, color: hexColor(clip.color) },
        children: [
          {
            name: 'Notes',
            attrs: { id: id() },
            children: clip.notes.map((note) => ({
              name: 'Note',
              attrs: {
                time: beats.span(origin, note.start),
                duration: beats.span(origin + note.start, note.duration),
                channel: channelNumber,
                key: Math.min(127, Math.max(0, Math.round(note.pitch))),
                vel: Math.min(1, Math.max(0, note.velocity)),
                rel: Math.min(1, Math.max(0, note.velocity)),
              },
            })),
          },
        ],
      };
    }

    const info = options.audio?.(clip.source) ?? { channels: 2, sampleRate: 48000, duration: clip.offset + clip.duration };

    return {
      name: 'Clip',
      attrs: {
        time,
        duration,
        contentTimeUnit: 'seconds',
        playStart: clip.offset,
        playStop: clip.offset + clip.duration,
        fadeTimeUnit: 'seconds',
        fadeInTime: clip.fadeIn,
        fadeOutTime: clip.fadeOut,
        name,
        color: hexColor(clip.color),
      },
      children: [
        {
          name: 'Audio',
          attrs: { algorithm: 'raw', channels: info.channels, duration: info.duration, sampleRate: Math.round(info.sampleRate), id: id() },
          children: [{ name: 'File', attrs: { path: file(clip.source) } }],
        },
      ],
    };
  };

  const lanes: XmlNode[] = state.tracks.map((track) => {
    const ids = params.get(track.id)!;
    const automation = AUTOMATION_PARAMS.filter((param) => track.automation?.[param]?.length).map(
      (param): XmlNode => ({
        name: 'Points',
        attrs: { unit: param === 'volume' ? 'linear' : 'normalized', id: id() },
        children: [
          { name: 'Target', attrs: { parameter: ids[param] } },
          ...track.automation![param]!.map((point) => ({
            name: 'RealPoint',
            attrs: { time: beats.at(point.time), value: param === 'pan' ? toNormalized(point.value) : point.value, interpolation: 'linear' },
          })),
        ],
      }),
    );

    return {
      name: 'Lanes',
      attrs: { track: trackIds.get(track.id), id: id() },
      children: [
        {
          name: 'Clips',
          attrs: { id: id() },
          children: state.clips.filter((clip) => clip.track === track.id).map((clip) => clipNode(clip, track)),
        },
        ...automation,
      ],
    };
  });

  const markers = state.markers ?? [];
  const tempo = state.tempo ?? [];
  let current = meter;
  const meterPoints = tempo
    .filter((change) => {
      const changed = change.meter && change.meter.join('/') !== current.join('/');

      current = change.meter ?? current;

      return changed;
    })
    .map((change) => ({ name: 'TimeSignaturePoint', attrs: { time: beats.at(change.time), numerator: change.meter![0], denominator: change.meter![1] } }));

  const project: XmlNode = {
    name: 'Project',
    attrs: { version: '1.0' },
    children: [
      { name: 'Application', attrs: { name: options.application?.name ?? 'Toneflix Studio', version: options.application?.version ?? '1.0' } },
      {
        name: 'Transport',
        children: [
          { name: 'Tempo', attrs: { max: 999, min: 20, unit: 'bpm', value: bpm, id: tempoId, name: 'Tempo' } },
          { name: 'TimeSignature', attrs: { denominator: meter[1], numerator: meter[0], id: meterId } },
        ],
      },
      { name: 'Structure', children: [...tracks, ...busTracks, master] },
      {
        name: 'Arrangement',
        attrs: { id: id() },
        children: [
          { name: 'Lanes', attrs: { timeUnit: 'beats', id: id() }, children: lanes },
          markers.length > 0 && {
            name: 'Markers',
            attrs: { id: id() },
            children: markers.map((marker) => ({ name: 'Marker', attrs: { time: beats.at(marker.time), name: marker.name, color: hexColor(marker.color) } })),
          },
          tempo.length > 0 && {
            name: 'TempoAutomation',
            attrs: { unit: 'bpm', id: id() },
            children: [
              { name: 'Target', attrs: { parameter: tempoId } },
              { name: 'RealPoint', attrs: { time: 0, value: bpm, interpolation: 'hold' } },
              ...tempo.map((change) => ({ name: 'RealPoint', attrs: { time: beats.at(change.time), value: change.bpm, interpolation: 'hold' } })),
            ],
          },
          meterPoints.length > 0 && {
            name: 'TimeSignatureAutomation',
            attrs: { id: id() },
            children: [{ name: 'Target', attrs: { parameter: meterId } }, { name: 'TimeSignaturePoint', attrs: { time: 0, numerator: meter[0], denominator: meter[1] } }, ...meterPoints],
          },
        ],
      },
      { name: 'Scenes' },
    ],
  };

  const meta = options.metadata ?? {};
  const metadata: XmlNode = {
    name: 'MetaData',
    children: [
      meta.title !== undefined && { name: 'Title', text: meta.title },
      meta.artist !== undefined && { name: 'Artist', text: meta.artist },
      meta.copyright !== undefined && { name: 'Copyright', text: meta.copyright },
      meta.website !== undefined && { name: 'Website', text: meta.website },
      meta.comment !== undefined && { name: 'Comment', text: meta.comment },
    ],
  };

  return { project: writeXml(project), metadata: writeXml(metadata) };
};

type TimeUnit = 'beats' | 'seconds';

/** A file's name without folders or extension, for a readable source id. */
const baseName = (filePath: string) =>
  filePath
    .split(/[\\/]/)
    .pop()!
    .replace(/\.[^.]+$/, '') || 'audio';

const unitOf = (element: XmlElement | undefined, attr: string, fallback: TimeUnit): TimeUnit => {
  const raw = element?.attrs[attr];

  return raw === 'seconds' || raw === 'beats' ? raw : fallback;
};

/** Content elements a clip can hold. */
const CONTENT = new Set(['Notes', 'Audio', 'Warps', 'Clips', 'Lanes']);

/** Where a warped timeline's time falls in its content, between and past the warp points. */
const warpTime = (warps: XmlElement, time: number) => {
  const points = children(warps, 'Warp')
    .map((w) => [numberAttr(w, 'time'), numberAttr(w, 'contentTime')] as const)
    .sort((a, b) => a[0] - b[0]);

  if (points.length < 2) return time - (points[0]?.[0] ?? 0) + (points[0]?.[1] ?? 0);

  let i = points.findIndex(([at]) => at > time);

  if (i < 0) i = points.length - 1;
  if (i === 0) i = 1;

  const [t0, c0] = points[i - 1]!;
  const [t1, c1] = points[i]!;

  return t1 === t0 ? c0 : c0 + ((time - t0) * (c1 - c0)) / (t1 - t0);
};

/** A clip's audio file and where in it a time in the clip's content falls, in seconds. */
interface AudioContent {
  file: string;
  /** Seconds into the file for a content time */
  seek: (time: number) => number;
}

/** A note in content time, in the content's own unit. */
interface RawNote {
  time: number;
  duration: number;
  key: number;
  velocity: number;
  channel: number;
}

/**
 * Read a DAWproject's `project.xml`. Gives the timeline state, the tempo and meter
 * at the start, the mixer with its buses and, for each source, the file it names.
 * Tempo ramps become steps at their points, and warped audio plays at its own speed.
 */
export const fromDawProject = (xml: string, metadataXml?: string): ImportedProject => {
  const root = parseXml(xml);
  if (root.name !== 'Project') throw new Error('Not a DAWproject');

  const transport = child(root, 'Transport');
  const signature = child(transport, 'TimeSignature');
  const meter: [number, number] = [numberAttr(signature, 'numerator', 4), numberAttr(signature, 'denominator', 4)];
  const arrangement = child(root, 'Arrangement');
  const arrangementLanes = child(arrangement, 'Lanes');
  const laneUnit = unitOf(arrangementLanes, 'timeUnit', 'beats');

  const { start: opening, changes: tempo } = readTempo(arrangement, child(transport, 'Tempo')?.attrs.value === undefined ? 120 : numberAttr(child(transport, 'Tempo'), 'value'), meter);
  const bpm = opening.bpm;
  const startMeter = opening.meter;
  const grid = new Grid({ bpm, meter: startMeter });

  grid.setTempo(tempo);

  const seconds = (time: number, unit: TimeUnit) => tidy(unit === 'seconds' ? time : grid.timeAtQuarters(time));
  const span = (start: number, length: number, unit: TimeUnit) => tidy(unit === 'seconds' ? length : grid.timeAtQuarters(grid.quarters(start) + length) - start);

  const mixer: ImportedProject['mixer'] = { master: {}, tracks: {}, buses: [] };
  const tracks: Track[] = [];
  const clips: Clip[] = [];
  const files: Record<string, string> = {};
  const sourceOf = new Map<string, string>();
  /** DAWproject channel id to our track or bus id; the master is `null` */
  const channelTarget = new Map<string, string | null>();
  /** Volume and pan parameter ids to the track they belong to */
  const paramTarget = new Map<string, { track: string; param: AutomationParam }>();
  const trackOf = new Map<string, { id: string; channel?: XmlElement; element: XmlElement }>();
  const pendingRoutes: { key: string | null; channel: XmlElement }[] = [];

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

  const settingsOf = (channel: XmlElement | undefined): Partial<ChannelSettings> => {
    const volume = child(channel, 'Volume');
    const pan = child(channel, 'Pan');
    const unit = volume?.attrs.unit;
    const raw = numberAttr(volume, 'value', 1);

    return {
      volume: unit === 'decibel' ? (raw <= -96 ? 0 : 10 ** (raw / 20)) : raw,
      pan: pan?.attrs.unit === 'normalized' || !pan?.attrs.unit ? fromNormalized(numberAttr(pan, 'value', 0.5)) : numberAttr(pan, 'value', 0),
      mute: child(channel, 'Mute')?.attrs.value === 'true',
      solo: channel?.attrs.solo === 'true',
    };
  };

  // Tracks with clip lanes are tracks; channels with none are the master or buses
  const withClips = new Set<string>();

  const markLanes = (element: XmlElement | undefined, track?: string) => {
    for (const lane of element?.children ?? []) {
      const owner = lane.attrs.track ?? track;

      if (owner && (lane.name === 'Clips' || lane.name === 'Notes' || lane.name === 'Warps' || lane.name === 'Audio')) withClips.add(owner);
      if (lane.name === 'Lanes') markLanes(lane, owner);
    }
  };

  markLanes(arrangementLanes);

  const visit = (element: XmlElement, nested = false) => {
    for (const node of element.children) {
      if (node.name !== 'Track' && (nested || node.name !== 'Channel')) continue;

      const channel = node.name === 'Channel' ? node : child(node, 'Channel');
      const role = channel?.attrs.role ?? 'regular';
      const contentType = node.attrs.contentType ?? '';
      const nodeId = node.attrs.id ?? '';

      if (role === 'master') {
        mixer.master = settingsOf(channel);
        if (channel?.attrs.id) channelTarget.set(channel.attrs.id, null);
      } else if (node.name === 'Track' && (withClips.has(nodeId) || (role === 'regular' && !children(node, 'Track').length))) {
        const id = `t${tracks.length + 1}`;
        const color = hexColor(node.attrs.color);

        tracks.push({ id, name: node.attrs.name || `Track ${tracks.length + 1}`, ...(color && { color }), ...(/\bnotes\b/.test(contentType) && { instrument: { id: 'synth' } }) });
        mixer.tracks[id] = settingsOf(channel);
        trackOf.set(nodeId, { id, channel, element: node });
        if (channel?.attrs.id) channelTarget.set(channel.attrs.id, id);
        if (channel) pendingRoutes.push({ key: id, channel });

        for (const param of AUTOMATION_PARAMS) {
          const paramId = child(channel, param === 'volume' ? 'Volume' : 'Pan')?.attrs.id;

          if (paramId) paramTarget.set(paramId, { track: id, param });
        }
      } else if (channel) {
        const id = `bus${(mixer.buses.length) + 1}`;
        const color = hexColor(node.attrs.color);

        mixer.buses.push({ id, name: node.attrs.name || channel.attrs.name || `Bus ${(mixer.buses.length) + 1}`, ...(color && { color }), settings: settingsOf(channel) });
        if (channel.attrs.id) channelTarget.set(channel.attrs.id, id);
        pendingRoutes.push({ key: id, channel });
      }

      if (node.name === 'Track') visit(node, true);
    }
  };

  visit(child(root, 'Structure') ?? root);

  // Outputs and sends once every channel has an id of ours
  for (const { key, channel } of pendingRoutes) {
    const output = channel.attrs.destination ? channelTarget.get(channel.attrs.destination) : null;
    const sends = children(child(channel, 'Sends'), 'Send').flatMap((send): Send[] => {
      const bus = send.attrs.destination ? channelTarget.get(send.attrs.destination) : undefined;

      return bus ? [{ bus, level: numberAttr(child(send, 'Volume'), 'value', 1), ...(send.attrs.type === 'pre' && { pre: true }) }] : [];
    });
    const settings = key && key.startsWith('bus') ? mixer.buses.find((bus) => bus.id === key)?.settings : key ? mixer.tracks[key] : undefined;

    if (!settings) continue;
    if (output) settings.output = output;
    if (sends.length) settings.sends = sends;
  }

  const automation = new Map<string, Partial<Record<AutomationParam, AutomationPoint[]>>>();
  const drumTracks = new Set<string>();

  const readNotes = (container: XmlElement, unit: TimeUnit): RawNote[] =>
    container.children.flatMap((node): RawNote[] => {
      if (node.name === 'Notes') {
        return children(node, 'Note').map((note) => ({
          time: numberAttr(note, 'time'),
          duration: numberAttr(note, 'duration'),
          key: numberAttr(note, 'key', 60),
          velocity: numberAttr(note, 'vel', 0.8),
          channel: numberAttr(note, 'channel'),
        }));
      }

      // Clips inside a clip, like Bitwig's: their notes shift by each inner clip's place
      if (node.name === 'Clips') {
        return children(node, 'Clip').flatMap((inner) => {
          const innerUnit = unitOf(inner, 'contentTimeUnit', unit);
          const start = numberAttr(inner, 'time');
          const playStart = numberAttr(inner, 'playStart');
          const length = numberAttr(inner, 'duration', Infinity);

          return readNotes(inner, innerUnit)
            .filter((note) => note.time >= playStart && note.time < playStart + length)
            .map((note) => ({ ...note, time: note.time - playStart + start }));
        });
      }

      if (node.name === 'Lanes') return readNotes(node, unitOf(node, 'timeUnit', unit));

      return [];
    });

  /** The audio a clip plays and how its content time maps into the file. */
  const readAudio = (container: XmlElement, unit: TimeUnit): AudioContent | undefined => {
    for (const node of container.children) {
      if (node.name === 'Audio') {
        const filePath = child(node, 'File')?.attrs.path;

        if (filePath) return { file: filePath, seek: (time) => (unit === 'seconds' ? time : grid.timeAtQuarters(time)) };
      }

      if (node.name === 'Warps') {
        const inner = readAudio(node, unitOf(node, 'contentTimeUnit', 'seconds'));

        if (inner) return { file: inner.file, seek: (time) => inner.seek(warpTime(node, time)) };
      }

      if (node.name === 'Clips') {
        const inner = children(node, 'Clip');

        for (const clip of inner) {
          const audio = readAudio(clip, unitOf(clip, 'contentTimeUnit', unit));
          if (!audio) continue;

          const start = numberAttr(clip, 'time');
          const playStart = numberAttr(clip, 'playStart');

          return { file: audio.file, seek: (time) => audio.seek(time - start + playStart) };
        }
      }

      if (node.name === 'Lanes') {
        const inner = readAudio(node, unitOf(node, 'timeUnit', unit));

        if (inner) return inner;
      }
    }

    return undefined;
  };

  const readClip = (element: XmlElement, track: string, unit: TimeUnit) => {
    const time = numberAttr(element, 'time');
    const start = seconds(time, unit);
    const contentUnit = unitOf(element, 'contentTimeUnit', unit);
    const fadeUnit = unitOf(element, 'fadeTimeUnit', unit);
    const playStart = numberAttr(element, 'playStart');
    const contentLength = element.attrs.duration === undefined ? undefined : numberAttr(element, 'duration');
    const duration = contentLength === undefined ? 0 : span(start, contentLength, unit);
    const name = element.attrs.name;
    const color = hexColor(element.attrs.color);

    if (![...element.children].some((node) => CONTENT.has(node.name))) return;

    const raw = readNotes(element, contentUnit);

    if (raw.length || children(element, 'Notes').length) {
      const loopStart = numberAttr(element, 'loopStart', NaN);
      const loopEnd = numberAttr(element, 'loopEnd', NaN);
      const loopLength = loopEnd - loopStart;
      const contentEnd = contentLength !== undefined && contentUnit === unit ? playStart + contentLength : undefined;
      const tiled = raw.filter((note) => !(loopLength > 0) || note.time < loopEnd);

      // A looped clip repeats its loop for as long as the clip runs
      if (loopLength > 0 && contentEnd !== undefined) {
        const loop = raw.filter((note) => note.time >= loopStart && note.time < loopEnd);

        for (let shift = loopLength; loopStart + shift < contentEnd && shift <= 4096 * loopLength; shift += loopLength) {
          for (const note of loop) if (note.time + shift < contentEnd) tiled.push({ ...note, time: note.time + shift });
        }
      }

      const toSeconds = (contentTime: number) => {
        const quarters = contentUnit === 'seconds' ? null : grid.quarters(start) + contentTime - playStart;

        return quarters === null ? contentTime - playStart : grid.timeAtQuarters(quarters) - start;
      };

      const notes: Note[] = tiled
        .map((note) => {
          const noteStart = toSeconds(note.time);

          return {
            pitch: note.key,
            start: tidy(noteStart),
            duration: tidy(Math.max(0.01, toSeconds(note.time + note.duration) - noteStart)),
            velocity: Math.min(1, Math.max(0, note.velocity)),
            channel: note.channel,
          };
        })
        .filter((note) => note.start >= -1e-9 && (!duration || note.start < duration))
        .map(({ channel, ...note }) => {
          if (channel === DRUM_CHANNEL) drumTracks.add(track);

          return { ...note, start: Math.max(0, note.start) };
        })
        .sort((a, b) => a.start - b.start || a.pitch - b.pitch);

      const end = notes.reduce((last, note) => Math.max(last, note.start + note.duration), 0);

      clips.push(makeNoteClip({ track, start, duration: duration || end || grid.bar, notes, ...(name && { name }), ...(color && { color }) }));

      return;
    }

    const audio = readAudio(element, contentUnit);
    if (!audio) return;

    const fade = (attr: string) => {
      const length = numberAttr(element, attr);

      return fadeUnit === 'seconds' ? length : span(start, length, 'beats');
    };

    clips.push(
      makeClip({
        track,
        source: sourceId(audio.file),
        start,
        duration,
        offset: Math.max(0, audio.seek(playStart)),
        fadeIn: fade('fadeInTime'),
        fadeOut: fade('fadeOutTime'),
        ...(name && { name }),
        ...(color && { color }),
      }),
    );
  };

  const readPoints = (element: XmlElement, unit: TimeUnit) => {
    const target = paramTarget.get(child(element, 'Target')?.attrs.parameter ?? '');
    if (!target) return;

    const isNormalized = element.attrs.unit === 'normalized' || (target.param === 'pan' && !element.attrs.unit);
    const points = children(element, 'RealPoint').map((point) => {
      const raw = numberAttr(point, 'value');
      const value = target.param === 'pan' ? (isNormalized ? fromNormalized(raw) : raw) : element.attrs.unit === 'decibel' ? 10 ** (raw / 20) : raw;

      return { time: seconds(numberAttr(point, 'time'), unit), value };
    });
    const entry = automation.get(target.track) ?? {};

    entry[target.param] = [...(entry[target.param] ?? []), ...points].sort((a, b) => a.time - b.time);
    automation.set(target.track, entry);
  };

  const readLanes = (element: XmlElement | undefined, unit: TimeUnit, owner?: string) => {
    for (const lane of element?.children ?? []) {
      const trackKey = lane.attrs.track ?? owner;
      const track = trackKey ? trackOf.get(trackKey)?.id : undefined;
      const laneUnit = unitOf(lane, 'timeUnit', unit);

      if (lane.name === 'Lanes') readLanes(lane, laneUnit, trackKey);
      if (lane.name === 'Points') readPoints(lane, laneUnit);
      if (lane.name === 'Clips' && track) for (const clip of children(lane, 'Clip')) readClip(clip, track, laneUnit);
    }
  };

  readLanes(arrangementLanes, laneUnit);

  tracks.forEach((entry, index) => {
    const { instrument: declared, ...rest } = entry;
    const points = automation.get(entry.id);
    const hasNotes = clips.some((clip) => clip.track === entry.id && clip.notes);
    const instrument = hasNotes || declared ? { id: drumTracks.has(entry.id) ? 'drums' : 'synth' } : undefined;

    tracks[index] = { ...rest, ...(points && { automation: points }), ...(instrument && { instrument }) };
  });

  const markersElement = child(arrangement, 'Markers');
  const markerUnit = unitOf(markersElement, 'timeUnit', laneUnit);
  const markers: Marker[] = children(markersElement, 'Marker').map((marker, i) => {
    const color = hexColor(marker.attrs.color);

    return { id: `m${i + 1}`, time: seconds(numberAttr(marker, 'time'), markerUnit), name: marker.attrs.name || `Marker ${i + 1}`, ...(color && { color }) };
  });

  const comment = metadataXml ? child(parseXml(metadataXml), 'Comment')?.text.trim() : undefined;
  const application = child(root, 'Application')?.attrs.name;

  return {
    state: { tracks, clips, markers, tempo },
    bpm,
    meter: startMeter,
    mixer,
    files,
    ...(application && { application }),
    ...(comment && { notes: comment }),
  };
};

/** Tempo and meter changes from the arrangement's automation, timed in seconds along the tempo they make. */
const readTempo = (arrangement: XmlElement | undefined, bpm: number, meter: [number, number]) => {
  const tempoLane = child(arrangement, 'TempoAutomation');
  const meterLane = child(arrangement, 'TimeSignatureAutomation');
  const tempoUnit = unitOf(tempoLane, 'timeUnit', 'beats');
  const meterUnit = unitOf(meterLane, 'timeUnit', 'beats');
  const events = new Map<string, { at: number; unit: TimeUnit; bpm?: number; meter?: [number, number] }>();

  const add = (at: number, unit: TimeUnit, change: { bpm?: number; meter?: [number, number] }) => {
    const key = `${unit}:${at}`;

    events.set(key, { at, unit, ...events.get(key), ...change });
  };

  for (const point of children(tempoLane, 'RealPoint')) add(numberAttr(point, 'time'), tempoUnit, { bpm: numberAttr(point, 'value', bpm) });
  for (const point of children(meterLane, 'TimeSignaturePoint')) add(numberAttr(point, 'time'), meterUnit, { meter: [numberAttr(point, 'numerator', 4), numberAttr(point, 'denominator', 4)] });

  const grid = new Grid({ bpm, meter });
  const changes: TempoChange[] = [];
  const timed = [...events.values()].map((event) => ({ ...event, beats: event.unit === 'beats' ? event.at : NaN }));

  // Beats come first in order; seconds are placed as they are reached
  timed.sort((a, b) => (a.unit === b.unit ? a.at - b.at : a.unit === 'seconds' ? a.at - grid.timeAtQuarters(b.at) : grid.timeAtQuarters(a.at) - b.at));

  let currentBpm = bpm;
  let currentMeter = meter;
  const start = { bpm, meter };

  for (const event of timed) {
    const time = tidy(event.unit === 'seconds' ? event.at : grid.timeAtQuarters(event.at));
    const nextBpm = event.bpm ?? currentBpm;
    const nextMeter = event.meter ?? currentMeter;

    if (time <= 1e-6) {
      currentBpm = start.bpm = nextBpm;
      currentMeter = start.meter = nextMeter;
      grid.set({ bpm: start.bpm, meter: start.meter });
      continue;
    }

    if (nextBpm === currentBpm && nextMeter.join('/') === currentMeter.join('/')) continue;

    changes.push({ id: `tc${changes.length + 1}`, time, bpm: nextBpm, ...(nextMeter.join('/') !== currentMeter.join('/') && { meter: nextMeter }) });
    currentBpm = nextBpm;
    currentMeter = nextMeter;
    grid.setTempo(changes);
  }

  return { start, changes };
};
