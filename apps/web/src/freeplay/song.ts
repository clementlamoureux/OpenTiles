// A free-play recording as a song, so the practice screen plays it back as it plays a piece in
// Listen: falling notes, lit keys and the piano, on the keyboard or this device as "Plays on" says.
// Nothing was played to a beat, so the song keeps the seconds as they were at 120 bpm (two beats
// a second) in bars of 4/4, as the MIDI file does (midi-file.ts).
import type { Measure, Song, SongNote } from '@opentiles/song-model';
import type { RecordedNote } from './recorder';
import { BPM } from './midi-file';

const BEATS_PER_SECOND = BPM / 60;
const BAR = 4;
/** Notes from middle C up are drawn in the right hand's colour, those below in the left's. */
const SPLIT = 60;

export function recordingToSong(notes: readonly RecordedNote[], title: string): Song {
  const sorted = [...notes].sort((a, b) => a.time - b.time || a.pitch - b.pitch);
  let end = 0;
  for (const n of sorted) end = Math.max(end, (n.time + n.duration) * BEATS_PER_SECOND);
  const bars = Math.max(1, Math.ceil(end / BAR));
  const measures: Measure[] = Array.from({ length: bars }, (_, i) => ({
    index: i,
    number: String(i + 1),
    sourceIndex: i,
    startBeat: i * BAR,
    lengthBeats: BAR,
  }));
  const songNotes: SongNote[] = sorted.map((n, i) => {
    const startBeat = n.time * BEATS_PER_SECOND;
    const left = n.pitch < SPLIT;
    return {
      id: `n${i}`,
      pitch: n.pitch,
      startBeat,
      durationBeats: Math.max(0.01, n.duration * BEATS_PER_SECOND),
      hand: left ? 'left' : 'right',
      staff: left ? 2 : 1,
      voice: 1,
      part: 0,
      measureIndex: Math.min(bars - 1, Math.floor(startBeat / BAR)),
      velocity: n.velocity,
      sourceRefs: [],
    };
  });
  return {
    title,
    format: 'midi',
    notes: songNotes,
    measures,
    tempos: [{ beat: 0, bpm: BPM }],
    timeSignatures: [{ beat: 0, numerator: BAR, denominator: 4 }],
    keySignatures: [],
    parts: [{ name: 'Piano' }],
    lengthBeats: end > 0 ? end : BAR,
    warnings: [],
  };
}
