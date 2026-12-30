/** Sound from the microphone, as 16 kHz mono samples. Nothing is kept, and only turning Submarine on opens it. */
export interface Microphone {
  /** The device stays with this window but gives nothing. */
  mute(on: boolean): void;
  /** Lets go at once. */
  release(): void;
}
export type OpenMicrophone = (onSamples: (samples: Float32Array) => void, onLost: () => void) => Promise<Microphone>;

export const SAMPLE_RATE = 16000;

export function pcm16(parts: readonly Float32Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) for (const value of part) {
    const held = Math.max(-1, Math.min(1, value));
    out[at++] = Math.round(held < 0 ? held * 32768 : held * 32767);
  }
  return out;
}

// Runs on the audio thread. Samples go over in pieces of 50 ms.
const worklet = `registerProcessor('submarine-microphone', class extends AudioWorkletProcessor {
  constructor() { super(); this.held = new Float32Array(800); this.size = 0; }
  process(inputs) {
    for (const value of inputs[0][0] ?? []) {
      this.held[this.size++] = value;
      if (this.size === this.held.length) { this.port.postMessage(this.held.slice()); this.size = 0; }
    }
    return true;
  }
});`;

export const openMicrophone: OpenMicrophone = async (onSamples, onLost) => {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') throw new DOMException('', 'NotSupportedError');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
  let context: AudioContext | undefined;
  const release = () => {
    for (const track of stream.getTracks()) { track.onended = null; track.stop(); }
    if (!context) return;
    context.onstatechange = null;
    if (context.state !== 'closed') void context.close().catch(() => {});
  };
  try {
    // The browser turns the microphone's own rate into the one the recogniser takes.
    const opened = context = new AudioContext({ sampleRate: SAMPLE_RATE });
    if (opened.sampleRate !== SAMPLE_RATE) throw new DOMException('', 'NotSupportedError');
    const url = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }));
    try { await opened.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
    await opened.resume();
    const node = new AudioWorkletNode(opened, 'submarine-microphone', { channelCount: 1, channelCountMode: 'explicit' });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => onSamples(data);
    for (const track of stream.getAudioTracks()) track.onended = onLost;
    // Another program may pause the sound of this window. It must not look as if it still listened.
    opened.onstatechange = () => { if (opened.state !== 'running') opened.resume().catch(onLost); };
    // It plays silence. A node that leads nowhere is not run by every browser.
    opened.createMediaStreamSource(stream).connect(node).connect(opened.destination);
    return { release, mute(on) { for (const track of stream.getAudioTracks()) track.enabled = !on; } };
  } catch (error) { release(); throw error; }
};
