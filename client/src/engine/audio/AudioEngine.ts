import { CONFIG } from '../../config';

export type SfxKind = 'click' | 'build' | 'collect' | 'train' | 'sword' | 'levelup' | 'error';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private musicEl: HTMLAudioElement | null = null;
  muted = false;
  musicPlaying = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      this.ctx = new AudioContext();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  playSfx(kind: SfxKind): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const tone = (freq: number, endFreq: number, dur: number, type: OscillatorType, gainVal = 0.08): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    };

    switch (kind) {
      case 'click':
        tone(520, 680, 0.06, 'triangle', 0.04);
        break;
      case 'build':
        tone(160, 72, 0.16, 'square', 0.06);
        setTimeout(() => tone(320, 440, 0.12, 'triangle', 0.05), 50);
        break;
      case 'collect':
        tone(660, 990, 0.12, 'sine', 0.07);
        setTimeout(() => tone(990, 1320, 0.14, 'sine', 0.06), 70);
        break;
      case 'train':
        tone(280, 420, 0.14, 'sawtooth', 0.05);
        break;
      case 'sword':
        tone(900, 180, 0.18, 'sawtooth', 0.06);
        break;
      case 'levelup':
        [523, 659, 784, 1046].forEach((f, idx) => {
          setTimeout(() => tone(f, f * 1.02, 0.18, 'triangle', 0.07), idx * 95);
        });
        break;
      case 'error':
        tone(220, 130, 0.18, 'sawtooth', 0.05);
        break;
    }
  }

  toggleMusic(track = 'Spirit of Eternity.mp3'): boolean {
    if (!this.musicEl) {
      this.musicEl = new Audio(`${CONFIG.musicBase}/${encodeURIComponent(track)}`);
      this.musicEl.loop = true;
      this.musicEl.volume = 0.28;
    }
    if (this.musicPlaying) {
      this.musicEl.pause();
      this.musicPlaying = false;
    } else {
      this.muted = false;
      void this.musicEl.play().catch(() => {
        this.musicPlaying = false;
      });
      this.musicPlaying = true;
    }
    return this.musicPlaying;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.muted && this.musicEl) {
      this.musicEl.pause();
      this.musicPlaying = false;
    }
    return this.muted;
  }
}
