// Free play: the recorder (keys, releases and the sustain pedal), its MIDI file, the live sound,
// the sustain pedal from Web MIDI, the route and the stored recordings.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { midiToSong, parseMidiFile } from '@opentiles/song-model';
import { Recorder, MIN_DURATION, recordingLength } from '../src/freeplay/recorder';
import { PPQ, recordingToMidi, vlq } from '../src/freeplay/midi-file';
import { LiveSound } from '../src/freeplay/live-sound';
import type { Instrument } from '../src/audio/instrument';
import { parseSustainPedal } from '../src/input/midi-message';
import { href, parseHash } from '../src/lib/router';
import { db } from '../src/storage/db';
import {
  addRecording,
  deleteRecording,
  listRecordings,
  renameRecording,
} from '../src/storage/recordings';
import { clockTime } from '../src/freeplay/Recordings';
import { recordingToSong } from '../src/freeplay/song';
import { PracticeSession } from '../src/views/session';
import type { Song } from '@opentiles/song-model';

describe('Recorder', () => {
  it('keeps notes relative to the start, in order', () => {
    const r = new Recorder();
    r.start(10);
    r.press(64, 80, 10.5);
    r.press(60, 100, 10.25);
    r.release(60, 11);
    r.release(64, 11.5);
    expect(r.stop(12)).toEqual([
      { pitch: 60, time: 0.25, duration: 0.75, velocity: 100 },
      { pitch: 64, time: 0.5, duration: 1, velocity: 80 },
    ]);
    expect(r.recording).toBe(false);
  });

  it('ignores keys before start and after stop', () => {
    const r = new Recorder();
    r.press(60, 90, 0);
    r.release(60, 0.5);
    expect(r.recording).toBe(false);
    r.start(1);
    r.release(60, 1.2); // pressed before the recording started
    expect(r.stop(2)).toEqual([]);
  });

  it('ends keys still down when it stops', () => {
    const r = new Recorder();
    r.start(0);
    r.press(60, 90, 1);
    expect(r.stop(3)).toEqual([{ pitch: 60, time: 1, duration: 2, velocity: 90 }]);
  });

  it('holds notes let go under the sustain pedal until it comes up', () => {
    const r = new Recorder();
    r.start(0);
    r.pedal(true, 0.1);
    r.press(60, 90, 0.2);
    r.release(60, 0.4);
    r.pedal(false, 1.2);
    r.press(62, 90, 1.5);
    r.release(62, 1.6);
    expect(r.stop(2)).toEqual([
      { pitch: 60, time: 0.2, duration: 1, velocity: 90 },
      { pitch: 62, time: 1.5, duration: 0.1, velocity: 90 },
    ]);
  });

  it('knows a pedal already down when it starts', () => {
    const r = new Recorder();
    r.start(0, true);
    r.press(60, 90, 0);
    r.release(60, 0.1);
    expect(r.stop(1)[0]?.duration).toBe(1);
  });

  it('ends a note where the same key is pressed again, even held by the pedal', () => {
    const r = new Recorder();
    r.start(0);
    r.pedal(true, 0);
    r.press(60, 90, 0);
    r.release(60, 0.2);
    r.press(60, 70, 0.5);
    r.pedal(false, 0.8);
    r.release(60, 1);
    expect(r.stop(2)).toEqual([
      { pitch: 60, time: 0, duration: 0.5, velocity: 90 },
      { pitch: 60, time: 0.5, duration: 0.5, velocity: 70 },
    ]);
  });

  it('keeps very short taps and early timestamps', () => {
    const r = new Recorder();
    r.start(5);
    r.press(60, 200, 4.99);
    r.release(60, 4.995);
    const [n] = r.stop(6);
    expect(n).toEqual({ pitch: 60, time: 0, duration: MIN_DURATION, velocity: 127 });
  });

  it('measures the length', () => {
    const notes = [
      { pitch: 60, time: 0, duration: 1, velocity: 90 },
      { pitch: 64, time: 0.5, duration: 2, velocity: 90 },
    ];
    expect(recordingLength(notes)).toBe(2.5);
  });
});

describe('recordingToMidi', () => {
  it('writes variable-length quantities', () => {
    expect(vlq(0)).toEqual([0]);
    expect(vlq(0x7f)).toEqual([0x7f]);
    expect(vlq(0x80)).toEqual([0x81, 0x00]);
    expect(vlq(0x3fff)).toEqual([0xff, 0x7f]);
  });

  it('reads back as the notes played, at 120 bpm', () => {
    const notes = [
      { pitch: 60, time: 0, duration: 0.5, velocity: 100 },
      { pitch: 60, time: 0.5, duration: 0.5, velocity: 80 },
      { pitch: 67, time: 0.25, duration: 1.5, velocity: 60 },
    ];
    const file = parseMidiFile(recordingToMidi(notes, 'Mon morceau'));
    expect(file.format).toBe(0);
    expect(file.ppq).toBe(PPQ);
    expect(file.tempos[0]?.bpm).toBe(120);
    expect(file.trackNames).toContain('Mon morceau');
    const ticksPerSecond = PPQ * 2;
    const got = file.notes
      .map((n) => ({
        pitch: n.pitch,
        time: n.startTick / ticksPerSecond,
        duration: (n.endTick - n.startTick) / ticksPerSecond,
        velocity: n.velocity,
      }))
      .sort((a, b) => a.time - b.time || a.pitch - b.pitch);
    expect(got).toEqual([...notes].sort((a, b) => a.time - b.time || a.pitch - b.pitch));
  });

  it('imports as a song the library can practise', () => {
    const song = midiToSong(
      recordingToMidi([
        { pitch: 60, time: 0, duration: 0.5, velocity: 90 },
        { pitch: 62, time: 0.5, duration: 0.5, velocity: 90 },
      ]),
      { fallbackTitle: 'Free' },
    );
    expect(song.notes.map((n) => n.pitch)).toEqual([60, 62]);
  });
});

describe('LiveSound', () => {
  function fake() {
    const log: string[] = [];
    const instrument: Instrument = {
      volume: 1,
      noteOn: (pitch, velocity) => {
        log.push(`on ${pitch} ${velocity}`);
        return { stop: () => log.push(`off ${pitch}`) };
      },
      play: () => ({ stop: () => {} }),
      click: () => {},
    };
    return { log, instrument };
  }

  it('sounds a key until it is let go', () => {
    const { log, instrument } = fake();
    const s = new LiveSound(() => instrument);
    s.press(60, 90);
    s.release(60);
    expect(log).toEqual(['on 60 90', 'off 60']);
  });

  it('keeps keys let go under the pedal sounding until it comes up', () => {
    const { log, instrument } = fake();
    const s = new LiveSound(() => instrument);
    s.pedal(true);
    s.press(60, 90);
    s.release(60);
    expect(log).toEqual(['on 60 90']);
    s.pedal(false);
    expect(log).toEqual(['on 60 90', 'off 60']);
  });

  it('stops the old note when a key is pressed again', () => {
    const { log, instrument } = fake();
    const s = new LiveSound(() => instrument);
    s.press(60, 90);
    s.press(60, 50);
    s.silence();
    expect(log).toEqual(['on 60 90', 'off 60', 'on 60 50', 'off 60']);
  });

  it('plays nothing without an instrument', () => {
    const s = new LiveSound(() => null);
    expect(() => {
      s.press(60, 90);
      s.release(60);
    }).not.toThrow();
  });
});

describe('parseSustainPedal', () => {
  it('reads controller 64 on any channel', () => {
    expect(parseSustainPedal([0xb0, 64, 127])).toBe(true);
    expect(parseSustainPedal([0xb3, 64, 64])).toBe(true);
    expect(parseSustainPedal([0xb0, 64, 63])).toBe(false);
    expect(parseSustainPedal([0xb0, 64, 0])).toBe(false);
  });

  it('ignores every other message', () => {
    expect(parseSustainPedal([0xb0, 67, 127])).toBeNull();
    expect(parseSustainPedal([0x90, 64, 127])).toBeNull();
    expect(parseSustainPedal([0xb0, 64])).toBeNull();
    expect(parseSustainPedal(null)).toBeNull();
  });
});

describe('free play route', () => {
  it('has its own page', () => {
    expect(parseHash('#/free-play')).toEqual({ name: 'free-play' });
    expect(href({ name: 'free-play' })).toBe('#/free-play');
  });

  it('shows lengths as minutes and seconds', () => {
    expect(clockTime(0)).toBe('0:00');
    expect(clockTime(9.9)).toBe('0:09');
    expect(clockTime(125)).toBe('2:05');
  });
});

describe('stored recordings', () => {
  afterEach(async () => {
    await db.recordings.clear();
  });

  it('adds, lists newest first, renames and deletes', async () => {
    const notes = [{ pitch: 60, time: 0, duration: 1, velocity: 90 }];
    const a = await addRecording({ title: 'A', createdAt: 1, duration: 1, notes });
    const b = await addRecording({ title: 'B', createdAt: 2, duration: 1, notes });
    expect((await listRecordings()).map((r) => r.title)).toEqual(['B', 'A']);
    await renameRecording(a, '  Prélude  ');
    expect((await db.recordings.get(a))?.title).toBe('Prélude');
    await deleteRecording(b);
    expect((await listRecordings()).map((r) => r.id)).toEqual([a]);
  });
});

describe('the practice session in free play', () => {
  const empty: Song = {
    title: 'Free play',
    format: 'midi',
    notes: [],
    measures: [],
    tempos: [{ beat: 0, bpm: 120 }],
    timeSignatures: [],
    keySignatures: [],
    parts: [{ name: 'Piano' }],
    lengthBeats: 0,
    warnings: [],
  };

  function freeSession() {
    let time = 0;
    const log: string[] = [];
    const piano: Instrument = {
      volume: 1,
      noteOn: (pitch) => {
        log.push(`on ${pitch}`);
        return { stop: () => log.push(`off ${pitch}`) };
      },
      play: (pitch) => {
        log.push(`play ${pitch}`);
        return { stop: () => {} };
      },
      click: () => {},
    };
    const session = new PracticeSession(empty, () => time);
    session.free = true;
    session.setSynth(piano);
    return { session, log, at: (t: number) => (time = t) };
  }

  it('never judges a key nor ends the run', () => {
    const { session } = freeSession();
    session.input({ pitch: 60, time: 0, velocity: 90, confidence: 1, source: 'touch' });
    const s = session.status();
    expect(s.finished).toBe(false);
    expect(s.correct + s.wrong).toBe(0);
    expect(session.keys.get(60)).toBe('held');
    session.release(60, 0.2);
    expect(session.keys.has(60)).toBe(false);
  });

  it('sounds an on-screen key for as long as it is held, and longer under the pedal', () => {
    const { session, log } = freeSession();
    session.input({ pitch: 60, time: 0, velocity: 90, confidence: 1, source: 'touch' });
    session.release(60, 0.5);
    session.pedal(true, 0.6);
    session.input({ pitch: 62, time: 0.7, velocity: 90, confidence: 1, source: 'touch' });
    session.release(62, 0.8);
    expect(log).toEqual(['on 60', 'off 60', 'on 62']);
    session.pedal(false, 1);
    expect(log).toEqual(['on 60', 'off 60', 'on 62', 'off 62']);
  });

  it('records what is played between start and stop', () => {
    const { session, at } = freeSession();
    at(1);
    session.startRecording();
    expect(session.status().recordingFree).toBe(true);
    session.input({ pitch: 64, time: 1.5, velocity: 70, confidence: 1, source: 'midi' });
    session.release(64, 2);
    at(3);
    expect(session.recordedFor()).toBe(2);
    expect(session.stopRecording()).toEqual([
      { pitch: 64, time: 0.5, duration: 0.5, velocity: 70 },
    ]);
    expect(session.status().recordingFree).toBe(false);
  });
});

describe('recordingToSong', () => {
  it('plays the recording in bars of 4/4 at 120 bpm, split between the hands at middle C', () => {
    const song = recordingToSong(
      [
        { pitch: 64, time: 0.5, duration: 0.5, velocity: 80 },
        { pitch: 48, time: 0, duration: 2.5, velocity: 60 },
      ],
      'Take 1',
    );
    expect(song.title).toBe('Take 1');
    expect(
      song.notes.map((n) => [n.pitch, n.startBeat, n.durationBeats, n.hand, n.velocity]),
    ).toEqual([
      [48, 0, 5, 'left', 60],
      [64, 1, 1, 'right', 80],
    ]);
    expect(song.measures).toHaveLength(2);
    expect(song.lengthBeats).toBe(5);
    expect(song.notes[1]?.measureIndex).toBe(0);
  });
});
