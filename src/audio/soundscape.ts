/**
 * Quiet, optional procedural Web Audio cues using zero external assets.
 * Respects browser autoplay rules and can be muted/unmuted anytime.
 */
export class Soundscape {
  private ctx: AudioContext | null = null;
  enabled = true;

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) return null;
      this.ctx = new AudioCtor();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  toggle(): boolean {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    volume: number,
    type: OscillatorType = "sine",
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, freqEnd),
      now + durationSec,
    );

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playFood(): void {
    this.playTone(392, 523.25, 0.14, 0.028, "sine");
  }

  playTree(): void {
    this.playTone(220, 293.66, 0.22, 0.025, "triangle");
  }

  playWater(): void {
    this.playTone(580, 920, 0.12, 0.022, "sine");
  }

  playHeal(): void {
    this.playTone(523.25, 523.25, 0.25, 0.026, "sine", 0);
    this.playTone(659.25, 659.25, 0.28, 0.022, "sine", 0.07);
  }

  playSpawn(): void {
    this.playTone(440, 440, 0.22, 0.024, "sine", 0);
    this.playTone(659.25, 659.25, 0.28, 0.022, "sine", 0.08);
  }

  playBirth(): void {
    this.playTone(587.33, 587.33, 0.22, 0.018, "sine", 0);
    this.playTone(783.99, 783.99, 0.28, 0.016, "sine", 0.08);
  }

  private lastWorkSoundMs = 0;

  playLearn(): void {
    this.playTone(659.25, 783.99, 0.14, 0.012, "sine", 0);
  }

  playPickup(): void {
    const now = performance.now();
    if (now - this.lastWorkSoundMs < 350) return;
    this.lastWorkSoundMs = now;
    this.playTone(349.23, 440, 0.09, 0.014, "sine", 0);
  }

  playDeposit(): void {
    const now = performance.now();
    if (now - this.lastWorkSoundMs < 350) return;
    this.lastWorkSoundMs = now;
    this.playTone(440, 523.25, 0.13, 0.016, "triangle", 0);
  }

  playHearthCreated(): void {
    this.playTone(392, 392, 0.22, 0.022, "sine", 0);
    this.playTone(523.25, 523.25, 0.25, 0.02, "sine", 0.08);
    this.playTone(659.25, 659.25, 0.3, 0.018, "sine", 0.16);
  }
}
