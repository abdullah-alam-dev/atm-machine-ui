/**
 * Tiny synthesised sound effects via the Web Audio API (no audio files).
 * The AudioContext is created lazily on the first user gesture.
 */

type AudioCtor = typeof AudioContext;

export type SoundName = 'key' | 'success' | 'error' | 'motor' | 'print' | 'notice';

export class SoundBoard {
  private ctx: AudioContext | null = null;
  enabled: boolean;
  /** Hard mute regardless of the user preference (used by the scripted demo mode). */
  private readonly silent: boolean;

  constructor(enabled: boolean, silent = false) {
    this.enabled = enabled;
    this.silent = silent;
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor: AudioCtor | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
    } catch {
      return null;
    }
    return this.ctx;
  }

  private tone(
    ctx: AudioContext,
    freq: number,
    start: number,
    duration: number,
    { type = 'sine', gain = 0.05, endFreq }: { type?: OscillatorType; gain?: number; endFreq?: number } = {},
  ): void {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(endFreq, start + duration);
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(amp).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  play(name: SoundName): void {
    if (!this.enabled || this.silent) return;
    const ctx = this.context();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime;

    switch (name) {
      case 'key':
        this.tone(ctx, 1320, t, 0.07, { type: 'square', gain: 0.025 });
        break;
      case 'notice':
        this.tone(ctx, 880, t, 0.12, { gain: 0.04 });
        break;
      case 'success':
        this.tone(ctx, 880, t, 0.12, { type: 'triangle', gain: 0.05 });
        this.tone(ctx, 1320, t + 0.11, 0.2, { type: 'triangle', gain: 0.05 });
        break;
      case 'error':
        this.tone(ctx, 220, t, 0.16, { type: 'sawtooth', gain: 0.03 });
        this.tone(ctx, 180, t + 0.17, 0.22, { type: 'sawtooth', gain: 0.03 });
        break;
      case 'motor':
        this.tone(ctx, 90, t, 0.7, { type: 'sawtooth', gain: 0.018, endFreq: 140 });
        this.tone(ctx, 140, t + 0.6, 0.4, { type: 'sawtooth', gain: 0.014, endFreq: 70 });
        break;
      case 'print':
        for (let i = 0; i < 14; i++) this.tone(ctx, 2400 + (i % 3) * 200, t + i * 0.09, 0.03, { type: 'square', gain: 0.012 });
        break;
    }
  }
}
