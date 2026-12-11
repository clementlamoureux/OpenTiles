// Free play (no piece): what the learner plays, kept as notes with their start, length and
// velocity. Pure, so the order of keys, releases and the sustain pedal can be tested without a DOM.
// The pedal is baked into the lengths: a note let go under the pedal lasts until the pedal comes
// up, so a recording plays back and exports as it sounded.

export interface RecordedNote {
  pitch: number;
  /** Seconds from the start of the recording. */
  time: number;
  /** Seconds, the pedal included. */
  duration: number;
  /** 1–127. */
  velocity: number;
}

/** The shortest note kept: a key tapped and let go within one event still sounds. */
export const MIN_DURATION = 0.02;

interface Open {
  time: number;
  velocity: number;
}

export class Recorder {
  private t0: number | null = null;
  /** Keys down, by pitch. */
  private readonly down = new Map<number, Open>();
  /** Keys let go while the pedal holds them. */
  private readonly held = new Map<number, Open>();
  private notes: RecordedNote[] = [];
  private pedalDown = false;

  /** True between `start` and `stop`. */
  get recording(): boolean {
    return this.t0 !== null;
  }

  /** Seconds since the recording started, or 0 when not recording. */
  elapsed(time: number): number {
    return this.t0 === null ? 0 : Math.max(0, time - this.t0);
  }

  /**
   * Starts a new recording at `time`. Keys already down when it starts are not in it (their start
   * is before it), but the pedal's state is.
   */
  start(time: number, pedalDown = false): void {
    this.t0 = time;
    this.down.clear();
    this.held.clear();
    this.notes = [];
    this.pedalDown = pedalDown;
  }

  press(pitch: number, velocity: number, time: number): void {
    if (this.t0 === null) return;
    // The same key again: the sounding note ends where the new one starts.
    this.close(this.down, pitch, time);
    this.close(this.held, pitch, time);
    this.down.set(pitch, { time, velocity: clampVelocity(velocity) });
  }

  release(pitch: number, time: number): void {
    if (this.t0 === null) return;
    const open = this.down.get(pitch);
    if (!open) return;
    this.down.delete(pitch);
    if (this.pedalDown) this.held.set(pitch, open);
    else this.add(pitch, open, time);
  }

  pedal(down: boolean, time: number): void {
    this.pedalDown = down;
    if (this.t0 === null || down) return;
    for (const pitch of [...this.held.keys()]) this.close(this.held, pitch, time);
  }

  /** Ends the recording at `time`: every note still sounding ends there. Returns the notes in order. */
  stop(time: number): RecordedNote[] {
    if (this.t0 === null) return [];
    for (const pitch of [...this.down.keys()]) this.close(this.down, pitch, time);
    for (const pitch of [...this.held.keys()]) this.close(this.held, pitch, time);
    this.t0 = null;
    const notes = this.notes.sort((a, b) => a.time - b.time || a.pitch - b.pitch);
    this.notes = [];
    return notes;
  }

  private close(from: Map<number, Open>, pitch: number, time: number): void {
    const open = from.get(pitch);
    if (!open) return;
    from.delete(pitch);
    this.add(pitch, open, time);
  }

  private add(pitch: number, open: Open, end: number): void {
    const t0 = this.t0 ?? 0;
    // A MIDI timestamp may fall a moment before the recording started.
    const time = Math.max(0, open.time - t0);
    const duration = Math.max(MIN_DURATION, end - t0 - time);
    this.notes.push({
      pitch,
      time: round(time),
      duration: round(duration),
      velocity: open.velocity,
    });
  }
}

function clampVelocity(v: number): number {
  return Math.max(1, Math.min(127, Math.round(v) || 1));
}

/** Milliseconds are enough, and keep stored recordings small. */
function round(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/** When the last note of a recording stops sounding. */
export function recordingLength(notes: readonly RecordedNote[]): number {
  let end = 0;
  for (const n of notes) end = Math.max(end, n.time + n.duration);
  return end;
}
