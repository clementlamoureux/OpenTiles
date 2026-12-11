// Some Android tablets open Chrome's low-latency output and never pull sound from it: the context
// says "running" but its clock hardly moves and nothing is heard. unlockAudio swaps it for a context
// on the normal output ("playback") and the device keeps that choice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeContext {
  static made: FakeContext[] = [];
  /** The clock speed of contexts made with the low-latency hint (0 = stalled). */
  static interactiveSpeed = 0;
  state: AudioContextState = 'suspended';
  private startedAt = 0;
  private readonly speed: number;
  closed = false;
  constructor(readonly options: AudioContextOptions) {
    this.speed = options.latencyHint === 'playback' ? 1 : FakeContext.interactiveSpeed;
    FakeContext.made.push(this);
  }
  get currentTime(): number {
    return this.state === 'running' ? ((Date.now() - this.startedAt) / 1000) * this.speed : 0;
  }
  resume(): Promise<void> {
    this.state = 'running';
    this.startedAt = Date.now();
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
    return Promise.resolve();
  }
}

let store: Map<string, string>;

function stub(userAgent: string, maxTouchPoints = 0): void {
  store = new Map();
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
  vi.stubGlobal('window', {
    AudioContext: FakeContext,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  });
}

async function audio() {
  vi.resetModules();
  return import('../src/audio/context');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  FakeContext.made = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Tablet) AppleWebKit/537.36 Chrome/140 Safari/537.36';

describe('sound on an Android output that never plays', () => {
  it('swaps a stalled low-latency context for one on the normal output, and keeps that choice', async () => {
    stub(ANDROID);
    FakeContext.interactiveSpeed = 0.02;
    const a = await audio();
    // Two calls from one tap (pointerup, then click) both get the working context.
    const first = a.unlockAudio();
    const second = a.unlockAudio();
    await vi.advanceTimersByTimeAsync(500);
    const [ctx1, ctx2] = await Promise.all([first, second]);
    expect(FakeContext.made.map((c) => c.options.latencyHint)).toEqual(['interactive', 'playback']);
    expect(FakeContext.made[0]?.closed).toBe(true);
    expect(ctx1).toBe(FakeContext.made[1]);
    expect(ctx2).toBe(ctx1);
    expect(a.audioContext()).toBe(ctx1);
    expect(store.get('opentiles.audio.latencyHint')).toBe('playback');

    // The next visit asks for the normal output at once, with no wait.
    FakeContext.made = [];
    const b = await audio();
    await b.unlockAudio();
    expect(FakeContext.made.map((c) => c.options.latencyHint)).toEqual(['playback']);
  });

  it('keeps the low-latency context where its clock runs', async () => {
    stub(ANDROID);
    FakeContext.interactiveSpeed = 1;
    const a = await audio();
    const unlocking = a.unlockAudio();
    await vi.advanceTimersByTimeAsync(500);
    await unlocking;
    expect(FakeContext.made.map((c) => c.options.latencyHint)).toEqual(['interactive']);
    expect(store.has('opentiles.audio.latencyHint')).toBe(false);
  });

  it('checks an Android tablet showing the desktop site (Linux on a touch screen)', async () => {
    stub('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36', 10);
    FakeContext.interactiveSpeed = 0.02;
    const a = await audio();
    const unlocking = a.unlockAudio();
    await vi.advanceTimersByTimeAsync(500);
    await unlocking;
    expect(FakeContext.made.map((c) => c.options.latencyHint)).toEqual(['interactive', 'playback']);
  });

  it('does not wait to check on a Linux desktop without touch', async () => {
    stub('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36');
    FakeContext.interactiveSpeed = 0;
    const a = await audio();
    await a.unlockAudio();
    expect(FakeContext.made.map((c) => c.options.latencyHint)).toEqual(['interactive']);
  });

  it('does not wait to check anywhere but Android', async () => {
    // An iPad shows itself as a Mac with a touch screen.
    stub('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', 5);
    FakeContext.interactiveSpeed = 0;
    const a = await audio();
    await a.unlockAudio();
    expect(FakeContext.made.map((c) => c.options.latencyHint)).toEqual(['interactive']);
  });
});
