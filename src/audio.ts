import { PETALS } from './petals';

/** Plays every sound live, so there are no audio files to load. */
export class Sound {
  enabled = true;
  private context?: AudioContext;
  private output?: AudioNode;

  /** Browsers only allow sound after a tap or key press, so call this from one. */
  unlock(): void {
    try {
      this.context ??= new AudioContext({ latencyHint: 'interactive' });
      if (!this.output) {
        const compressor = this.context.createDynamicsCompressor();
        const volume = this.context.createGain();
        volume.gain.value = 0.55;
        volume.connect(compressor).connect(this.context.destination);
        this.output = volume;
        this.addEcho(volume, compressor);
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {});
    } catch {
      // No audio on this device; the game is fully playable without it.
    }
  }

  petal(pad: number, ms: number): void {
    const note = PETALS[pad]!.note;
    const length = Math.max(0.22, ms / 1000);
    this.tone(note, length, 0.5, 'triangle');
    this.tone(note * 2, length * 0.7, 0.13, 'sine');
    this.tone(note * 3.01, 0.09, 0.05, 'sine');
  }

  cleared(): void {
    this.tone(880, 0.16, 0.12, 'sine', 0.04);
    this.tone(1174.66, 0.28, 0.12, 'sine', 0.12);
  }

  retry(): void {
    this.tone(220, 0.2, 0.3, 'triangle');
    this.tone(261.63, 0.26, 0.3, 'triangle', 0.14);
  }

  over(): void {
    [392, 311.13, 233.08, 155.56].forEach((f, i) => this.tone(f, 0.5, 0.28, 'triangle', i * 0.13));
  }

  best(): void {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.45, 0.22, 'triangle', 0.65 + i * 0.1));
  }

  private tone(frequency: number, seconds: number, level: number, type: OscillatorType, delay = 0): void {
    if (!this.enabled || !this.context || !this.output || this.context.state === 'closed') return;
    const at = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(level, at + 0.008);
    envelope.gain.setTargetAtTime(level * 0.55, at + 0.02, 0.08);
    envelope.gain.setTargetAtTime(0, at + seconds * 0.7, 0.07);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + seconds + 0.5);
  }

  /** A quiet, darkening echo: the afterglow of each note. */
  private addEcho(from: AudioNode, to: AudioNode): void {
    const delay = this.context!.createDelay(1);
    const filter = this.context!.createBiquadFilter();
    const feedback = this.context!.createGain();
    delay.delayTime.value = 0.21;
    filter.type = 'lowpass';
    filter.frequency.value = 1400;
    feedback.gain.value = 0.24;
    from.connect(delay).connect(filter).connect(feedback).connect(delay);
    feedback.connect(to);
  }
}
