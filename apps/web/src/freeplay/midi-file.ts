// A free-play recording as a Standard MIDI File (type 0, one track): to download, or to add to the
// library like any imported MIDI file. Written on this device; nothing is uploaded.
import type { RecordedNote } from './recorder';

/** Ticks per quarter note. */
export const PPQ = 480;
/** The tempo written: nothing was played to a beat, so 120 bpm makes one second two beats. */
export const BPM = 120;

interface Event {
  tick: number;
  /** Note-offs before note-ons at the same tick, so a repeated key is not cut short. */
  order: number;
  bytes: number[];
}

/** A variable-length quantity, as MIDI files write delta times and lengths. */
export function vlq(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const out = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return out;
}

function text(type: number, s: string): number[] {
  const bytes = [...new TextEncoder().encode(s)].slice(0, 200);
  return [0xff, type, ...vlq(bytes.length), ...bytes];
}

function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** The notes as a MIDI file on channel 1, piano, at 120 bpm in 4/4. */
export function recordingToMidi(
  notes: readonly RecordedNote[],
  title = '',
): Uint8Array<ArrayBuffer> {
  const ticksPerSecond = (PPQ * BPM) / 60;
  const tick = (seconds: number) => Math.round(seconds * ticksPerSecond);
  const events: Event[] = [];
  for (const n of notes) {
    const pitch = Math.max(0, Math.min(127, Math.round(n.pitch)));
    const velocity = Math.max(1, Math.min(127, Math.round(n.velocity)));
    const on = tick(n.time);
    const off = Math.max(on + 1, tick(n.time + n.duration));
    events.push({ tick: on, order: 1, bytes: [0x90, pitch, velocity] });
    events.push({ tick: off, order: 0, bytes: [0x80, pitch, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const microsPerQuarter = Math.round(60_000_000 / BPM);
  const track: number[] = [
    ...(title ? [0, ...text(0x03, title)] : []),
    0,
    0xff,
    0x51,
    0x03,
    (microsPerQuarter >> 16) & 0xff,
    (microsPerQuarter >> 8) & 0xff,
    microsPerQuarter & 0xff,
    0,
    0xff,
    0x58,
    0x04,
    4,
    2,
    24,
    8,
    // Acoustic grand piano.
    0,
    0xc0,
    0,
  ];
  let last = 0;
  for (const e of events) {
    track.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  track.push(0, 0xff, 0x2f, 0x00);

  const header = [0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff];
  return new Uint8Array([...header, 0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track]);
}
