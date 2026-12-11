// One shared AudioContext. Safari only allows audio to start from a user gesture (spec §5), so
// the context is created and resumed inside click/tap handlers via unlockAudio().
import { t } from '../i18n';
import type { Instrument, Voice } from './instrument';

let context: AudioContext | null = null;
/** True once the context has run. Until then its clock stands still, so `now()` uses the page's. */
let ran = false;
/** How often `now()` has switched to another clock: once, when sound first starts. */
let switches = 0;
/** True once the context has been seen running: from then on a stop is a pause, not a lock. */
let started = false;
/** How long `unlockAudio` waits for sound to start before going on without it. */
const RESUME_WAIT_MS = 2000;
/**
 * True while a try to start sound is on its way (at most `RESUME_WAIT_MS`): the key the same tap
 * pressed is handed over, so the note that brings sound back is heard as it starts.
 */
let resuming = false;
/** Called whenever the context may have changed state (`onSoundChange`). */
const soundListeners = new Set<() => void>();

function soundChanged(): void {
  if (context?.state === 'running') started = true;
  for (const fn of soundListeners) fn();
}

export function audioContext(): AudioContext | null {
  return context;
}

/**
 * False while no gesture is under way and no context exists yet: then a browser that requires a
 * gesture refuses the new context ("The AudioContext was not allowed to start"). A touch's
 * pointerdown is such a moment in Chrome on Android, which lets sound start only once the finger
 * lifts; a context it made there stayed silent, and Listen played nothing. Where the browser does
 * not say (no `navigator.userActivation`), sound may always be tried.
 */
export function soundMayStart(): boolean {
  if (context) return true;
  const activation = (navigator as Navigator & { userActivation?: UserActivation }).userActivation;
  return !activation || activation.isActive;
}

/** Where the latency this device's sound needs is kept, once the low-latency output failed. */
const LATENCY_KEY = 'opentiles.audio.latencyHint';
/** How long a new context's clock is watched on Android before it is trusted. */
const STALL_CHECK_MS = 400;
/** Below this share of real time, the clock is taken for stalled (one Android tablet ran 0.02x). */
const STALL_SPEED = 0.1;
/** The first try at sound on this page, shared by every call that comes meanwhile. */
let opening: Promise<void> | null = null;
/** True once that first try has ended: later calls resume at once, inside their own gesture. */
let opened = false;

function contextClass(): typeof AudioContext {
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error(t('This browser does not support Web Audio.'));
  return Ctor;
}

/** The latency asked for: low unless this device's low-latency output was found silent. */
function latencyHint(): AudioContextLatencyCategory {
  try {
    return window.localStorage?.getItem(LATENCY_KEY) === 'playback' ? 'playback' : 'interactive';
  } catch {
    return 'interactive';
  }
}

function makeContext(hint: AudioContextLatencyCategory): AudioContext {
  const ctx = new (contextClass())({ latencyHint: hint });
  // Test doubles may have no events; the screen then hears of changes from the calls here.
  ctx.addEventListener?.('statechange', soundChanged);
  return ctx;
}

async function resumeContext(ctx: AudioContext): Promise<void> {
  if (ctx.state === 'running') return;
  let timer = 0;
  resuming = true;
  await Promise.race([
    ctx.resume(),
    new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, RESUME_WAIT_MS);
    }),
  ]).finally(() => {
    window.clearTimeout(timer);
    resuming = false;
  });
}

/**
 * Android, as far as the page can tell: its user agent says so, or, on a tablet showing the
 * desktop site (Chrome's default on large tablets), it says Linux on a touch screen. Not Apple:
 * WebKit would not let a context made after the check start without another tap.
 */
function mayStall(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/Android/i.test(ua)) return true;
  return /Linux/i.test(ua) && !/Macintosh|iPhone|iPad/i.test(ua) && navigator.maxTouchPoints > 0;
}

/**
 * True when `ctx` says it runs but its clock hardly moves. Some Android tablets open Chrome's
 * low-latency output and then never pull sound from it: the context is "running", nothing is heard
 * anywhere in the app, and the practice clock stands still. Their normal output works.
 */
async function stalled(ctx: AudioContext): Promise<boolean> {
  const ct0 = ctx.currentTime;
  const p0 = performance.now();
  await new Promise<void>((resolve) => window.setTimeout(resolve, STALL_CHECK_MS));
  const real = (performance.now() - p0) / 1000;
  return ctx.state === 'running' && ctx.currentTime - ct0 < real * STALL_SPEED;
}

/**
 * Makes the context and starts it. On Android, a low-latency context whose clock does not move is
 * swapped for one on the normal output, and the device keeps that choice. The swap happens while
 * the tap's user activation still holds, so the new context may start too.
 */
async function open(): Promise<void> {
  const hint = latencyHint();
  context = makeContext(hint);
  await resumeContext(context);
  if (hint !== 'interactive' || !mayStall() || context.state !== 'running') return;
  if (!(await stalled(context))) return;
  const dead = context;
  dead.removeEventListener?.('statechange', soundChanged);
  void dead.close().catch(() => {});
  try {
    window.localStorage?.setItem(LATENCY_KEY, 'playback');
  } catch {
    // Not kept: the next visit checks again.
  }
  context = makeContext('playback');
  // The clock steps back to the new context's: what keeps times moves them (`clockSwitches`).
  if (ran) switches += 1;
  await resumeContext(context);
}

/**
 * Call from a user-gesture handler. Returns the context, running unless the browser could not
 * start it within a moment: Firefox keeps `resume()` pending while it cannot open a sound device
 * or still blocks audio, and the button that asked for sound must not freeze because of that.
 */
export async function unlockAudio(): Promise<AudioContext> {
  if (!opened) {
    opening ??= open().finally(() => {
      opened = true;
    });
    // A call while the first try is on its way waits for the context that try ends with.
    await opening;
  }
  const ctx = context as AudioContext;
  await resumeContext(ctx);
  // WebKit does not always fire statechange when it lets sound run again.
  soundChanged();
  return ctx;
}

/**
 * True while sound on this device had run and is now held up: iPadOS interrupted it (Siri, a call,
 * the screen lock, another app's audio) or suspended it. False before sound ever started, which is
 * a locked context, not a paused one. Notes handed to it meanwhile are not heard but queue up, and
 * would all sound at once when it runs again (P5-09).
 */
export function soundPaused(): boolean {
  if (!context) return false;
  if (context.state === 'running') {
    started = true;
    return false;
  }
  return (started || ran) && !resuming;
}

/**
 * Calls `fn` whenever the context may have changed state (its statechange event, and each try to
 * start it). Works before the context exists. Returns the unsubscribe.
 */
export function onSoundChange(fn: () => void): () => void {
  soundListeners.add(fn);
  return () => {
    soundListeners.delete(fn);
  };
}

const silent: Voice = { stop: () => {} };

/**
 * This device's instrument, handed nothing while its sound is held up (`soundPaused`): a key tapped,
 * a MIDI key echoed or the other hand played then is judged but not queued, so nothing bursts out
 * when the sound comes back. A MIDI keyboard's own sound is not held up and is not wrapped.
 */
export function whileSoundRuns(device: Instrument): Instrument {
  return {
    get volume() {
      return device.volume;
    },
    set volume(v: number) {
      device.volume = v;
    },
    get lookAhead() {
      return device.lookAhead;
    },
    noteOn: (pitch, velocity, when) =>
      soundPaused() ? silent : device.noteOn(pitch, velocity, when),
    play: (pitch, when, duration, velocity, held) =>
      soundPaused() ? silent : device.play(pitch, when, duration, velocity, held),
    pedal: (pedal, value, when) => {
      if (!soundPaused()) device.pedal?.(pedal, value, when);
    },
    click: (when, accent) => {
      if (!soundPaused()) device.click(when, accent);
    },
    silence: () => device.silence?.(),
  };
}

/**
 * True while sound on this device is running: notes scheduled now are heard when they are due.
 * False again while iPadOS interrupts or suspends the context, so the next tap or key resumes it
 * (Practice.tsx); in a browser nothing resumes it without a gesture, and in the iPad app a MIDI key
 * does too (Safari rules, docs/architecture.md).
 */
export function audioStarted(): boolean {
  return context !== null && context.state === 'running';
}

/**
 * Current time on the audio clock once it has run, or on the page's clock before: a context that
 * never starts would otherwise stop the falling notes and every run. Once it has run, the audio
 * clock stays the clock, even while iPadOS interrupts it (Siri, a call, the screen lock) or a route
 * change stalls it: a run then pauses with its sound and goes on where it was, and nothing is
 * scheduled ahead of a clock that stands still. What must not wait for the sound (a key's glow
 * fading after it is let go) runs on the page's clock meanwhile (`PracticeSession.frame`).
 */
export function now(): number {
  if (context && (ran || context.state === 'running')) {
    if (!ran) switches += 1;
    ran = true;
    return context.currentTime;
  }
  return performance.now() / 1000;
}

/**
 * How often `now()` has switched clocks (from the page's to the audio clock when sound first
 * starts). The practice session moves its kept times with a switch however small its step back: on
 * a page opened a moment ago the page's clock itself reads under half a second.
 */
export function clockSwitches(): number {
  return switches;
}
