import type { ChannelSettings } from '@toneflix/studio-audio';
import { isNoteClip, makeClip, type Clip, type TimelineState, type Track } from '@toneflix/studio-core';
import type { ReaperItem, ReaperState, ReaperTrack } from './bridge-protocol.ts';

/** Mixer settings by track id, as `Mixer.snapshot().tracks` gives them. */
export type MixerTracks = Readonly<Record<string, Pick<ChannelSettings, 'volume' | 'pan' | 'mute' | 'solo'>>>;

const round = (x: number) => Math.round(x * 1e6) / 1e6;

const points = (list?: readonly { time: number; value: number }[]) => (list?.length ? list.map((p) => ({ time: round(p.time), value: round(p.value) })) : undefined);

/**
 * The part of a session that REAPER keeps in step: audio tracks with their mixer settings
 * and automation, and the clips whose audio REAPER has a file for. Instrument tracks and
 * note clips stay in the studio.
 */
export const reaperStateOf = (state: TimelineState, mixer: MixerTracks, files: ReadonlyMap<string, string>, tempo: { bpm: number; meter?: [number, number] }): ReaperState => {
  const tracks = state.tracks.filter((track) => !track.instrument);
  const audio = new Set(tracks.map((track) => track.id));

  return {
    bpm: round(tempo.bpm),
    ...(tempo.meter && { meter: tempo.meter }),
    tracks: tracks.map((track): ReaperTrack => {
      const channel = mixer[track.id];
      const volume = points(track.automation?.volume);
      const pan = points(track.automation?.pan);

      return {
        id: track.id,
        name: track.name,
        ...(track.color && { color: track.color.toLowerCase() }),
        mute: channel?.mute ?? false,
        solo: channel?.solo ?? false,
        volume: round(channel?.volume ?? 1),
        pan: round(channel?.pan ?? 0),
        automation: { ...(volume && { volume }), ...(pan && { pan }) },
      };
    }),
    items: state.clips
      .filter((clip) => audio.has(clip.track) && !isNoteClip(clip) && files.has(clip.source))
      .map(
        (clip): ReaperItem => ({
          id: clip.id,
          track: clip.track,
          file: files.get(clip.source),
          start: round(clip.start),
          length: round(clip.duration),
          offset: round(clip.offset),
          gain: round(clip.gain),
          fadeIn: round(clip.fadeIn),
          fadeOut: round(clip.fadeOut),
          ...(clip.name && { name: clip.name }),
        }),
      ),
  };
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Fields that differ between two versions of an entry, or every field of a new one. */
const changed = <T extends object>(before: T | undefined, after: T) => (Object.keys(after) as (keyof T)[]).filter((key) => !before || !same(before[key], after[key]));

export interface ReaperChanges {
  state: TimelineState;
  /** Mixer settings to set, by track id */
  mixer: Record<string, Partial<ChannelSettings>>;
  /** The project's tempo, when it changed */
  bpm?: number;
  /** Whether anything changed at all */
  changed: boolean;
}

/**
 * Bring a session up to date with REAPER's project. Only what changed in REAPER since its
 * `last` project is applied, and only what REAPER once had is removed, so edits made in
 * the studio meanwhile survive. `sourceOf` names the studio source that plays a file.
 */
export const applyReaperState = (state: TimelineState, last: ReaperState | null, next: ReaperState, sourceOf: (file: string) => string): ReaperChanges => {
  const before = { tracks: new Map(last?.tracks.map((t) => [t.id, t])), items: new Map(last?.items.map((i) => [i.id, i])) };
  const nextTracks = new Set(next.tracks.map((t) => t.id));
  const nextItems = new Set(next.items.map((i) => i.id));
  const mixer: Record<string, Partial<ChannelSettings>> = {};
  let tracks = [...state.tracks];
  let clips = [...state.clips];
  let edited = false;

  for (const track of next.tracks) {
    const was = before.tracks.get(track.id);
    const fields = changed(was, track);
    const index = tracks.findIndex((t) => t.id === track.id);

    if (!fields.length && index >= 0) continue;

    const settings: Partial<ChannelSettings> = {};

    for (const field of fields) if (field === 'mute' || field === 'solo' || field === 'volume' || field === 'pan') Object.assign(settings, { [field]: track[field] });
    if (Object.keys(settings).length) mixer[track.id] = settings;

    const current: Track = index >= 0 ? tracks[index]! : { id: track.id, name: track.name };
    const updated: Track = { ...current };

    if (index < 0 || fields.includes('name')) updated.name = track.name;
    if (index < 0 || fields.includes('color')) {
      if (track.color) updated.color = track.color;
      else delete updated.color;
    }
    if (index < 0 || fields.includes('automation')) {
      const automation = { ...(track.automation?.volume && { volume: track.automation.volume }), ...(track.automation?.pan && { pan: track.automation.pan }) };

      if (Object.keys(automation).length) updated.automation = automation;
      else delete updated.automation;
    }

    if (index < 0) {
      tracks.push(updated);
      mixer[track.id] = { mute: track.mute, solo: track.solo, volume: track.volume, pan: track.pan };
      edited = true;
    } else if (!same(updated, current)) {
      tracks[index] = updated;
      edited = true;
    }
  }

  for (const id of before.tracks.keys()) {
    if (nextTracks.has(id) || !tracks.some((t) => t.id === id)) continue;

    tracks = tracks.filter((t) => t.id !== id);
    clips = clips.filter((c) => c.track !== id);
    edited = true;
  }

  for (const item of next.items) {
    const was = before.items.get(item.id);
    const fields = changed(was, item);
    const index = clips.findIndex((c) => c.id === item.id);

    if ((!fields.length && index >= 0) || !tracks.some((t) => t.id === item.track)) continue;

    const values: Partial<Clip> = {
      track: item.track,
      start: item.start,
      duration: item.length,
      offset: item.offset,
      gain: item.gain,
      fadeIn: item.fadeIn,
      fadeOut: item.fadeOut,
      ...(item.file && { source: sourceOf(item.file) }),
      ...(item.name && { name: item.name }),
    };
    const field: Record<keyof ReaperItem, (keyof Clip)[]> = { id: [], track: ['track'], file: ['source'], start: ['start'], length: ['duration'], offset: ['offset'], gain: ['gain'], fadeIn: ['fadeIn'], fadeOut: ['fadeOut'], name: ['name'] };

    if (index < 0) {
      if (!item.file) continue;

      clips.push(makeClip({ id: item.id, track: item.track, source: sourceOf(item.file), start: item.start, offset: item.offset, duration: item.length, gain: item.gain, fadeIn: item.fadeIn, fadeOut: item.fadeOut, ...(item.name && { name: item.name }) }));
      edited = true;
      continue;
    }

    const current = clips[index]!;
    const updated = { ...current };

    for (const key of fields.flatMap((f) => field[f])) if (values[key] !== undefined) Object.assign(updated, { [key]: values[key] });

    if (!same(updated, current)) {
      clips[index] = updated;
      edited = true;
    }
  }

  for (const id of before.items.keys()) {
    if (nextItems.has(id) || !clips.some((c) => c.id === id)) continue;

    clips = clips.filter((c) => c.id !== id);
    edited = true;
  }

  const bpm = last && Math.abs(last.bpm - next.bpm) > 1e-6 ? next.bpm : undefined;

  return {
    state: edited ? { ...state, tracks, clips } : state,
    mixer,
    ...(bpm !== undefined && { bpm }),
    changed: edited || Object.keys(mixer).length > 0 || bpm !== undefined,
  };
};
