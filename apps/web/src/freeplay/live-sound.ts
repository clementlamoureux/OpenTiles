// The sound of keys played freely: one voice per key, held by the sustain pedal after the key is
// let go, as on a piano. Takes its instrument when each key is pressed, so sound that starts late
// (Safari waits for a tap) or moves elsewhere is picked up by the next key.
import type { Instrument, Voice } from '../audio/instrument';

export class LiveSound {
  private readonly voices = new Map<number, Voice>();
  /** Keys let go while the pedal is down: they sound until it comes up. */
  private readonly held = new Set<number>();
  private pedalDown = false;

  constructor(private readonly instrument: () => Instrument | null) {}

  press(pitch: number, velocity: number): void {
    // The same key again: the old note stops as the new one starts.
    this.voices.get(pitch)?.stop();
    this.voices.delete(pitch);
    this.held.delete(pitch);
    const voice = this.instrument()?.noteOn(pitch, velocity);
    if (voice) this.voices.set(pitch, voice);
  }

  release(pitch: number): void {
    if (!this.voices.has(pitch)) return;
    if (this.pedalDown) {
      this.held.add(pitch);
      return;
    }
    this.end(pitch);
  }

  pedal(down: boolean): void {
    this.pedalDown = down;
    if (down) return;
    for (const pitch of [...this.held]) this.end(pitch);
  }

  /** Stops every note at once (leaving the screen). */
  silence(): void {
    for (const v of this.voices.values()) v.stop();
    this.voices.clear();
    this.held.clear();
  }

  private end(pitch: number): void {
    this.voices.get(pitch)?.stop();
    this.voices.delete(pitch);
    this.held.delete(pitch);
  }
}
