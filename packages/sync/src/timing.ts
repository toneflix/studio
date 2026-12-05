/** What sync code needs of an audio context to line its clock up with the page's. */
export type SyncContext = Pick<BaseAudioContext, 'currentTime'> & Partial<Pick<AudioContext, 'getOutputTimestamp'>>;

/** The page clock (`performance.now()`) and the audio clock at the same moment. */
const clocks = (context: SyncContext) => {
  const stamp = context.getOutputTimestamp?.();

  // The output timestamp places a context time at the moment it is heard, past output latency
  if (stamp?.performanceTime && stamp.contextTime !== undefined) return { page: stamp.performanceTime, audio: stamp.contextTime };

  return { page: performance.now(), audio: context.currentTime };
};

/** The page time, in milliseconds, at which a context time is heard. */
export const pageTimeAt = (context: SyncContext, contextTime: number) => {
  const { page, audio } = clocks(context);

  return page + (contextTime - audio) * 1000;
};

/** The context time heard at a page time in milliseconds, like a MIDI message's time stamp. */
export const contextTimeAt = (context: SyncContext, pageTime: number) => {
  const { page, audio } = clocks(context);

  return audio + (pageTime - page) / 1000;
};
