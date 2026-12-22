import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The parts of Web Audio the beep uses, with a clock the test moves by hand. */
class FakeAudioContext {
  static all: FakeAudioContext[] = [];
  state = "running";
  currentTime = 0;
  destination = {};
  onstatechange: (() => void) | null = null;
  starts: { at: number; stopped: boolean }[] = [];
  constructor() {
    FakeAudioContext.all.push(this);
  }
  createOscillator() {
    const entry = { at: -1, stopped: false };
    this.starts.push(entry);
    return {
      frequency: { value: 0 },
      connect: (node: object) => node,
      disconnect: () => undefined,
      start: (at: number) => {
        entry.at = at;
      },
      stop: (at?: number) => {
        if (at === undefined) entry.stopped = true;
      },
    };
  }
  createGain() {
    return {
      gain: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined },
      connect: (node: object) => node,
    };
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
  /** When the first beep still scheduled sounds, on the audio clock. */
  next(): number | undefined {
    return this.starts.find((entry) => !entry.stopped)?.at;
  }
}

describe("the beep at the end of a rest", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    vi.resetModules();
    FakeAudioContext.all = [];
    vi.stubGlobal("AudioContext", FakeAudioContext);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is scheduled for the end of the rest", async () => {
    const { beepAtTime } = await import("./restBeep");
    beepAtTime(Date.now() + 90_000);
    expect(FakeAudioContext.all[0].next()).toBeCloseTo(90);
  });

  it("keeps the real time after iPhone interrupts the audio, whose clock stops", async () => {
    const { beepAtTime } = await import("./restBeep");
    beepAtTime(Date.now() + 90_000);
    const audio = FakeAudioContext.all[0];
    audio.currentTime = 10;
    audio.state = "interrupted";
    audio.onstatechange?.();
    vi.setSystemTime(Date.now() + 60_000);
    audio.state = "running";
    audio.onstatechange?.();
    // 30 s of rest left, from an audio clock still at 10.
    expect(audio.next()).toBeCloseTo(40);
  });

  it("does not beep late, and starts a new context when the old one is not running", async () => {
    const { beepAtTime, cancelBeep } = await import("./restBeep");
    beepAtTime(Date.now() + 5_000);
    const old = FakeAudioContext.all[0];
    old.state = "interrupted";
    vi.setSystemTime(Date.now() + 60_000);
    beepAtTime(Date.now() + 90_000);
    expect(FakeAudioContext.all).toHaveLength(2);
    expect(old.next()).toBeUndefined();
    expect(FakeAudioContext.all[1].next()).toBeCloseTo(90);
    cancelBeep();
    expect(FakeAudioContext.all[1].next()).toBeUndefined();
  });
});
