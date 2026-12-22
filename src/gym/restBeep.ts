/**
 * The beep at the end of a rest, on top of whatever is playing.
 *
 * The audio session type is "ambient", set in index.html before anything else
 * runs (setting it only at the first rest left the app on iPhone's default when
 * it opened, which can stop other apps' audio): music or a podcast keeps playing
 * at its own volume and the beep sounds over it. Silent mode mutes it, and
 * nothing sounds with the phone locked or another app in front.
 *
 * The audio is open only while a beep is pending, and closed right after, so
 * opening or coming back to the app between rests touches no audio at all.
 *
 * The beep is scheduled on the audio clock, so it plays on time even if the
 * page's timers are slowed down. But that clock stops while iPhone interrupts
 * the page's audio (a call, Siri, the lock screen), which used to leave the
 * beep late or silent: so the time kept here is the wall clock's, and the beep
 * is scheduled again from it every time the audio comes back.
 */

const BEEPS_AT = [0, 0.3, 0.6];
const BEEP_SECONDS = 0.22;
const VOLUME = 0.6;

let context: AudioContext | null = null;
let nodes: OscillatorNode[] = [];
/** Wall-clock time (ms) of the beep still to come. */
let beepAt: number | null = null;

function silence(): void {
  for (const oscillator of nodes) {
    try {
      oscillator.stop();
    } catch {
      // already stopped
    }
    oscillator.disconnect();
  }
  nodes = [];
}

/** Closes the page's audio: with no beep pending there is no reason to hold it. */
function release(): void {
  silence();
  if (context == null) return;
  context.onstatechange = null;
  void context.close().catch(() => undefined);
  context = null;
}

/** Puts the pending beep on the audio clock, replacing any earlier schedule. */
function schedule(): void {
  if (context == null || context.state !== "running" || beepAt == null) return;
  const wait = (beepAt - Date.now()) / 1000;
  // Past its time: it is sounding now, or it was missed. A late beep only misleads.
  if (wait <= 0) return;
  silence();
  const audio = context;
  const start = audio.currentTime + wait;
  nodes = BEEPS_AT.map((offset) => {
    const at = start + offset;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(VOLUME, at + 0.02);
    gain.gain.setValueAtTime(VOLUME, at + BEEP_SECONDS - 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + BEEP_SECONDS);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + BEEP_SECONDS + 0.02);
    return oscillator;
  });
  nodes[nodes.length - 1].onended = () => {
    if (context === audio && !beepPending()) release();
  };
}

/**
 * Makes sure the page can sound. Only works from a tap. A context that is not
 * running is replaced instead of resumed: on iPhone, resuming an interrupted
 * one can hang.
 */
function wakeAudio(): void {
  if (typeof AudioContext !== "function" || context?.state === "running") return;
  release();
  const created = new AudioContext();
  context = created;
  created.onstatechange = () => {
    if (context === created) schedule();
  };
  if (created.state !== "running") void created.resume().catch(() => undefined);
}

/** Beeps at `time` (ms, wall clock). Call it from a tap. */
export function beepAtTime(time: number): void {
  silence();
  beepAt = time;
  wakeAudio();
  schedule();
}

/** A beep for a rest that was already running when the app opened: it needs the next tap to sound. */
export function expectBeepAt(time: number): void {
  beepAt = time;
}

export function cancelBeep(): void {
  beepAt = null;
  release();
}

function beepPending(): boolean {
  return beepAt != null && beepAt > Date.now();
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || context == null) return;
    if (!beepPending()) release();
    else if (context.state === "running") schedule();
    else void context.resume().catch(() => undefined);
  });
  document.addEventListener(
    "click",
    () => {
      if (!beepPending() || context?.state === "running") return;
      wakeAudio();
      schedule();
    },
    true,
  );
}
