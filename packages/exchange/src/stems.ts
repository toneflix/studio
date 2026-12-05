import { encodeWav, type AudioEngine } from '@toneflix/studio-audio';
import { Grid, timelineEnd, type TimelineState } from '@toneflix/studio-core';
import type { PluginRack } from '@toneflix/studio-plugins';
import type { StudioTimeline } from '@toneflix/studio-timeline';
import { toMidi } from './midi.ts';
import { zip, type ZipEntry } from './zip.ts';

export interface StemsOptions {
  /** Song name, for the folder and file names */
  name?: string;
  /** Tracks to render, by id; every track with clips when left out */
  tracks?: readonly string[];
  /** Plugins to print into each stem */
  plugins?: PluginRack;
  /** 16 or 24 bit WAV files; 24 by default */
  bitDepth?: 16 | 24;
  /** Who made it, for the notes file */
  app?: { name: string; version?: string };
  /** Called as each stem is rendered, for a progress bar */
  onProgress?: (done: number, total: number) => void;
}

const safe = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'stem';

const clock = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);

  return `${minutes}:${(seconds - minutes * 60).toFixed(3).padStart(6, '0')}`;
};

/** A plain text note of the tempo map and markers, so a stem set lines up in any DAW. */
export const stemNotes = (state: TimelineState, options: { bpm: number; meter: [number, number]; sampleRate: number; name: string; app?: StemsOptions['app'] }) => {
  const grid = new Grid({ bpm: options.bpm, meter: options.meter });

  grid.setTempo(state.tempo);

  const bar = (time: number) => {
    const at = grid.position(time);

    return `bar ${at.bar} beat ${at.beat}`;
  };

  const lines = [
    options.name,
    '',
    'Every file starts at the same moment: drop them all at the start of the first bar.',
    `Tempo ${options.bpm} BPM, ${options.meter[0]}/${options.meter[1]}, ${options.sampleRate} Hz.`,
  ];

  if (state.tempo?.length) {
    lines.push('', 'Tempo changes:');
    for (const change of state.tempo) lines.push(`  ${clock(change.time)} (${bar(change.time)}): ${change.bpm} BPM${change.meter ? `, ${change.meter[0]}/${change.meter[1]}` : ''}`);
  }

  if (state.markers?.length) {
    lines.push('', 'Markers:');
    for (const marker of [...state.markers].sort((a, b) => a.time - b.time)) lines.push(`  ${clock(marker.time)} (${bar(marker.time)}): ${marker.name}`);
  }

  if (options.app) lines.push('', `Made with ${options.app.name}${options.app.version ? ` ${options.app.version}` : ''}`);

  return `${lines.join('\n')}\n`;
};

/**
 * Render each track as its own WAV file, all from the start to the end of the song,
 * with its volume, pan, automation, plugins and the buses it plays or sends into.
 * Logic Pro, FL Studio, Ableton Live and every other DAW line them up when they are
 * dropped at the start of the first bar. The zip also holds the instrument tracks
 * as a MIDI file and a note of the tempo map and markers.
 */
export const exportStems = async (timeline: StudioTimeline, engine: AudioEngine, options: StemsOptions = {}) => {
  const state = timeline.state;
  const name = safe(options.name ?? 'Song');
  const folder = `${name} stems`;
  const to = timelineEnd(state);
  const ids = options.tracks ?? state.tracks.filter((track) => state.clips.some((clip) => clip.track === track.id)).map((track) => track.id);
  const tracks = state.tracks.filter((track) => ids.includes(track.id));
  const width = String(tracks.length).length;
  const used = new Set<string>();
  const entries: ZipEntry[] = [];
  const effects = options.plugins && ((track: string | null, context: BaseAudioContext, atStart: (task: () => unknown) => void) => (track === null ? [] : options.plugins!.renderEffects(track, context, atStart)));

  options.onProgress?.(0, tracks.length);

  for (const [index, track] of tracks.entries()) {
    const audio = await engine.render({ from: 0, to, tracks: [track.id], ...(effects && { effects }) });
    let file = `${folder}/${String(index + 1).padStart(width, '0')} ${safe(track.name)}.wav`;

    for (let n = 2; used.has(file); n++) file = file.replace(/( \d+)?\.wav$/, ` ${n}.wav`);
    used.add(file);
    entries.push({ name: file, data: new Uint8Array(encodeWav(audio, options.bitDepth ?? 24)) });
    options.onProgress?.(index + 1, tracks.length);
  }

  const instruments = tracks.filter((track) => track.instrument).map((track) => track.id);

  if (instruments.length) entries.push({ name: `${folder}/${name}.mid`, data: toMidi(state, { bpm: timeline.grid.bpm, meter: timeline.grid.meter, tracks: instruments, name }) });

  entries.push({
    name: `${folder}/Read me.txt`,
    data: new TextEncoder().encode(stemNotes(state, { bpm: timeline.grid.bpm, meter: timeline.grid.meter, sampleRate: engine.context.sampleRate, name, ...(options.app && { app: options.app }) })),
  });

  return { blob: new Blob([zip(entries) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), fileName: `${folder}.zip` };
};
