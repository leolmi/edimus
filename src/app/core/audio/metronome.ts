/** Tempo of the count-in when the montage has none at the playhead. */
const FALLBACK_BEAT = 0.5;
/** Beats of the count-in when the montage has no tempo at the playhead. */
const FALLBACK_COUNT = 4;

/** A tick of the metronome: a short tone that dies away, higher on the first beat of the bar. */
export function metronomeClick(sampleRate: number, downbeat: boolean): AudioBuffer {
  const length = Math.round(0.04 * sampleRate);
  const buffer = new AudioBuffer({ length, numberOfChannels: 1, sampleRate });
  const data = buffer.getChannelData(0);
  const pitch = downbeat ? 1760 : 1320;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    data[i] = 0.6 * Math.sin(2 * Math.PI * pitch * t) * Math.exp(-t / 0.008);
  }
  return buffer;
}

/** Plays ticks of the metronome at the context times given into `destination`; returns what silences them. */
export function playTicks(ctx: AudioContext, destination: AudioNode, ticks: { at: number; downbeat: boolean }[]): () => void {
  const output = new GainNode(ctx);
  output.connect(destination);
  const strong = metronomeClick(ctx.sampleRate, true);
  const weak = metronomeClick(ctx.sampleRate, false);
  const nodes = ticks.map((tick) => {
    const node = new AudioBufferSourceNode(ctx, { buffer: tick.downbeat ? strong : weak });
    node.connect(output);
    node.start(tick.at);
    return node;
  });
  return () => {
    for (const node of nodes) node.stop();
    output.disconnect();
  };
}

/** Count-in of a bar of 4 at 120 BPM ending at `time`, for a montage with no tempo there. */
export function plainCountIn(time: number): { time: number; downbeat: boolean }[] {
  return Array.from({ length: FALLBACK_COUNT }, (_, i) => ({ time: time - (FALLBACK_COUNT - i) * FALLBACK_BEAT, downbeat: i === 0 }));
}
