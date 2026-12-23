import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import {
  ArrowDown,
  ArrowLeft,
  Check,
  ChevronRight,
  Lock,
  LockOpen,
  Minus,
  NotebookPen,
  PenLine,
  Plus,
  Repeat,
  SkipForward,
  Timer,
  Trash2,
  Undo2,
} from "lucide-react";
import type { ExerciseDefinition, FreeTrainingDay, GymChoice, GymLetter, GymSessionLog } from "../types";
import {
  GYM_PLANS,
  SESSION_RULES,
  WARM_UP_TEXT,
  WEEKLY_TARGET,
  WEEKS_FOR_LIGHT,
  movementFor,
  movementOf,
  slotById,
  type GymSlot,
} from "../gym/gymPlan";
import {
  approachSets,
  backToList,
  chooseMovement,
  completeSlot,
  doLater,
  doNow,
  finishSession,
  gymDaysInARowBefore,
  gymLogOf,
  logSet,
  nextLetter,
  openGymDay,
  recentSetsForExercise,
  removeSet,
  reopenSession,
  restText,
  sessionsThisWeek,
  pastChoicesForSlot,
  setMeetsTarget,
  setNotesForSlot,
  lastNotesForExercise,
  setSessionNote,
  setSetNote,
  setSlotNote,
  slotsInDoneOrder,
  setWorkingWeight,
  setsForSlot,
  slotOutcome,
  skipSlot,
  setLightWeek,
  setTiredLegs,
  startMinimumSession,
  startSession,
  targetText,
  updateSet,
  loggedSetCount,
} from "../gym/gymSession";
import { setsSummary } from "../gym/gymProgress";
import { STALLED_LIFTS_FOR_REVIEW, stalledLifts } from "../gym/gymStall";
import { lightWeekText } from "../gym/lightWeek";
import { rememberOpenSession } from "../gym/openSession";
import { startRest, stopRest, useRestRemaining } from "../gym/restTimer";
import { sameContent } from "../canonicalJson";
import { useFlushOnHide } from "../useFlushOnHide";
import { formatWeight, normalizeName } from "../trainingText";
import { formatTrainingDate, localDateString } from "../trainingDate";
import { Button } from "./ui/button";

/**
 * Done and short of the target. Its own color, far from the app's yellow,
 * which means pending and actions («Hacer ahora», the current exercise).
 */
const UNDER = { text: "text-rose-400", fill: "bg-rose-500/15", border: "border-rose-500/40" };
const MET = { text: "text-green-500", fill: "bg-green-600/15", border: "border-green-600/40" };

/** How long after the last key a note is saved while you are still in the field. */
const NOTE_SAVE_MS = 800;

/** A note that opens on tap and saves as you type, when you leave the field and when the app closes. */
function NoteField({
  value,
  label,
  placeholder,
  onCommit,
}: {
  value: string | undefined;
  label: string;
  placeholder: string;
  onCommit: (note: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const saved = value ?? "";
  // While you type, the field is yours: a save (which trims the text) or a sync never rewrites it.
  useEffect(() => {
    if (!open) setDraft(saved);
  }, [saved, open]);
  const save = () => {
    if (open && draft.trim() !== saved) onCommit(draft);
  };
  const latestSave = useRef(save);
  useEffect(() => {
    latestSave.current = save;
  });
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => latestSave.current(), NOTE_SAVE_MS);
    return () => window.clearTimeout(id);
  }, [draft, open]);
  useFlushOnHide(save);
  if (!open && saved === "") {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="-my-1.5 flex min-h-11 w-full items-center gap-1.5 text-left text-xs text-muted-foreground">
        <NotebookPen className="h-3.5 w-3.5 shrink-0" /> {label}
      </button>
    );
  }
  return (
    <label className="block space-y-1">
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <NotebookPen className="h-3.5 w-3.5" /> {label}
    </span>
    <textarea
      aria-label={label}
      rows={2}
      autoFocus={open}
      value={draft}
      placeholder={placeholder}
      onFocus={() => setOpen(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        save();
        setOpen(false);
      }}
      className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
    />
    </label>
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
import { cn } from "@/lib/utils";

// ------------------------------------------------------------ number field

function parseNumber(text: string): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * A number you can type freely (72,5 included): the text is kept while
 * editing and only committed on blur or Enter, so a half-typed "72," is never
 * rewritten under your finger.
 */
function NumberField({
  value,
  onCommit,
  label,
  integer = false,
  className,
}: {
  value: number | null;
  onCommit: (value: number | null) => void;
  label: string;
  integer?: boolean;
  className?: string;
}) {
  const shown = value == null ? "" : integer ? String(value) : formatWeight(value);
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    if (draft == null) return;
    const parsed = parseNumber(draft);
    setDraft(null);
    onCommit(parsed == null ? null : integer ? Math.round(parsed) : parsed);
  }
  useFlushOnHide(commit);
  return (
    <input
      inputMode={integer ? "numeric" : "decimal"}
      enterKeyHint="done"
      aria-label={label}
      placeholder="?"
      className={cn(
        "rounded-md bg-muted/50 text-center font-bold outline-none focus:bg-muted focus:ring-2 focus:ring-primary",
        className,
      )}
      value={draft ?? shown}
      onFocus={(event) => {
        setDraft(shown);
        event.target.select();
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

// ------------------------------------------------------------------ home

interface GymHomeProps {
  freeTrainingDays: FreeTrainingDay[];
  onStart: (letter: GymLetter) => void;
  onOpen: (dayId: string) => void;
  onDelete: (dayId: string) => void;
  onHistory: () => void;
}

/** Main lifts that stopped progressing; from two on, the one notice to review the scheme. Nothing changes on its own. */
function StallNotice({ freeTrainingDays }: { freeTrainingDays: FreeTrainingDay[] }) {
  const stalls = useMemo(() => stalledLifts(freeTrainingDays), [freeTrainingDays]);
  if (stalls.length === 0) return null;
  return (
    <div className={cn("space-y-1 rounded-xl border p-3 text-sm", UNDER.border, UNDER.fill)}>
      {stalls.length >= STALLED_LIFTS_FOR_REVIEW && (
        <p className="font-semibold">
          {stalls.length} ejercicios principales frenados: es momento de revisar el esquema con Claude.
        </p>
      )}
      {stalls.map((stall) => (
        <p key={stall.exerciseId}>{stall.text}</p>
      ))}
    </div>
  );
}

export function GymHome({ freeTrainingDays, onStart, onOpen, onDelete, onHistory }: GymHomeProps) {
  const today = localDateString();
  const next = nextLetter(freeTrainingDays);
  const weekCount = sessionsThisWeek(freeTrainingDays, today);
  const lightWeek = lightWeekText(freeTrainingDays, today);
  const open = openGymDay(freeTrainingDays, today);
  const openGym = open == null ? null : gymLogOf(open);

  return (
    <div className="mx-auto max-w-lg space-y-5 px-4 pb-28 pt-6">
      <div>
        <div className="flex items-baseline justify-between">
          <h1 className="text-2xl font-bold">Gym</h1>
          <button type="button" onClick={onHistory} className="-my-3 min-h-11 text-sm text-muted-foreground">
            Semana: <strong className="text-foreground">{weekCount} de {WEEKLY_TARGET}</strong>
          </button>
        </div>
        {lightWeek != null && <p className="text-right text-sm text-muted-foreground">{lightWeek}</p>}
      </div>

      {open != null && openGym != null && (
        <div className="flex items-stretch overflow-hidden rounded-xl border-2 border-primary bg-primary/10">
          <button
            type="button"
            onClick={() => onOpen(open.id)}
            className="flex flex-1 items-center justify-between p-4 text-left"
          >
            <span>
              <span className="block text-lg font-semibold">
                Seguir {openGym.letter} · {GYM_PLANS[openGym.letter].title}
              </span>
              <span className="text-sm text-muted-foreground">
                {formatTrainingDate(open.date)} ·{" "}
                {openGym.startedAt == null ? "sin empezar" : `faltan ${openGym.queue.length}`}
              </span>
            </span>
            <ChevronRight className="h-5 w-5" />
          </button>
          {/* Only an empty start can be thrown away from here; one with sets is deleted from inside it, with a confirmation. */}
          {loggedSetCount(open) === 0 && (
            <button
              type="button"
              aria-label="Descartar este entrenamiento vacío"
              onClick={() => onDelete(open.id)}
              className="border-l border-primary/40 px-4 text-muted-foreground"
            >
              <Trash2 className="h-5 w-5" />
            </button>
          )}
        </div>
      )}

      <div>
        <p className="mb-2 text-sm font-medium text-muted-foreground">Nuevo entrenamiento</p>
        <div className="grid grid-cols-2 gap-3">
          {(["A", "B"] as const).map((letter) => (
            <button
              key={letter}
              type="button"
              onClick={() => onStart(letter)}
              className={cn(
                "flex h-32 flex-col items-center justify-center rounded-xl border-2 transition-colors",
                letter === next
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input bg-background",
              )}
            >
              <span className="text-4xl font-bold">{letter}</span>
              <span className="text-sm">{GYM_PLANS[letter].title}</span>
              {letter === next && <span className="mt-1 text-xs font-semibold">TOCA ESTA</span>}
            </button>
          ))}
        </div>
      </div>

      <StallNotice freeTrainingDays={freeTrainingDays} />
    </div>
  );
}

// --------------------------------------------------------------- session

interface GymSessionPageProps {
  day: FreeTrainingDay;
  freeTrainingDays: FreeTrainingDay[];
  exercises: Record<string, ExerciseDefinition>;
  onUpdate: (day: FreeTrainingDay) => void;
  onAddExercises: (exercises: ExerciseDefinition[]) => void;
  onSetExerciseSetup: (exerciseId: string, setup: string) => void;
  onDelete: (dayId: string) => void;
  onBack: () => void;
}

interface UndoEntry {
  label: string;
  previous: FreeTrainingDay;
}

/**
 * The undo steps of the last session open, kept when you go to another tab and
 * come back. They only apply to the day exactly as it was left.
 */
let leftSession: { day: FreeTrainingDay; undoStack: UndoEntry[] } | null = null;

function undoStackFor(day: FreeTrainingDay): UndoEntry[] {
  return leftSession != null && sameContent(leftSession.day, day) ? leftSession.undoStack : [];
}

/**
 * A training from another day opens locked, as in NutriApp: read-only until
 * the lock next to the title (or the E key) opens it. Today's is open. The
 * choice lasts while the screen is open.
 */
const LockContext = createContext<{ locked: boolean; toggle: () => void }>({ locked: false, toggle: () => undefined });

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

/** What every screen gets: the day, plus `act` for a decision that can be undone. */
type ScreenProps = GymSessionPageProps & {
  gym: GymSessionLog;
  act: (next: FreeTrainingDay, label: string) => void;
};

export function GymSessionPage(props: GymSessionPageProps) {
  const { day, onBack, onUpdate } = props;
  const gym = gymLogOf(day);
  const screen =
    gym == null
      ? "none"
      : gym.startedAt == null
        ? "overview"
        : gym.finishedAt != null || gym.queue.length === 0
          ? "summary"
          : "step";
  const [undoStack, setUndoStack] = useState<UndoEntry[]>(() => undoStackFor(day));
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const locked = !(unlocked ?? day.date === format(new Date(), "yyyy-MM-dd"));
  const toggleLock = () => setUnlocked(locked);
  useWakeLock(screen === "step" && !locked);
  useEffect(() => {
    setUnlocked(null);
  }, [day.id]);
  // A past session reopened to correct it is closed again when you leave it,
  // so it never sits as «in progress» (it was finished before: it has a finish event).
  // Updated after each commit (not during render), so the cleanup below still
  // sees the day being left when the screen switches to another day.
  const latest = useRef({ day, onUpdate, undoStack });
  useEffect(() => {
    latest.current = { day, onUpdate, undoStack };
  });
  useEffect(
    () => () => {
      const { day: last, onUpdate: update, undoStack: steps } = latest.current;
      leftSession = { day: last, undoStack: steps };
      const lastGym = gymLogOf(last);
      if (
        lastGym != null &&
        lastGym.finishedAt == null &&
        last.date !== format(new Date(), "yyyy-MM-dd") &&
        lastGym.events.some((entry) => entry.kind === "finish")
      ) {
        update(finishSession(last, new Date().toISOString()));
      }
    },
    [day.id],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "e" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      setUnlocked((current) => !(current ?? day.date === format(new Date(), "yyyy-MM-dd")));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [day.date]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);
  const undoDayId = useRef(day.id);
  useEffect(() => {
    if (undoDayId.current === day.id) return;
    undoDayId.current = day.id;
    setUndoStack([]);
  }, [day.id]);
  useEffect(() => {
    rememberOpenSession(day.id);
    return () => rememberOpenSession(null);
  }, [day.id]);

  if (gym == null) {
    return (
      <div className="mx-auto max-w-lg px-4 pt-6">
        <p>Este día no es una sesión A/B.</p>
        <Button variant="link" onClick={onBack}>
          Volver
        </Button>
      </div>
    );
  }

  const act = (next: FreeTrainingDay, label: string) => {
    setUndoStack((stack) => [...stack.slice(-19), { label, previous: day }]);
    onUpdate(next);
  };
  const last = undoStack[undoStack.length - 1];
  const undo = () => {
    if (last == null) return;
    setUndoStack((stack) => stack.slice(0, -1));
    onUpdate(last.previous);
  };

  const screenProps: ScreenProps = { ...props, gym, act };
  return (
    <LockContext.Provider value={{ locked, toggle: toggleLock }}>
      {locked && <Summary {...screenProps} />}
      {!locked && screen === "overview" && <Overview {...screenProps} />}
      {!locked && screen === "summary" && <Summary {...screenProps} />}
      {!locked && screen === "step" && <Step {...screenProps} />}
      {last != null && !locked && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3 backdrop-blur-sm">
          <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
            <span className="truncate text-sm">{last.label}</span>
            <Button variant="outline" className="h-11" onClick={undo}>
              <Undo2 className="mr-1 h-4 w-4" /> Deshacer
            </Button>
          </div>
        </div>
      )}
    </LockContext.Provider>
  );
}

function Header({ gym, onBack, right }: { gym: GymSessionLog; onBack: () => void; right?: ReactNode }) {
  const lock = useContext(LockContext);
  return (
    <div className="flex items-center justify-between">
      <button type="button" onClick={onBack} className="-ml-2 flex min-h-11 min-w-11 items-center gap-1 px-2 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Gym
      </button>
      <span className="flex items-center text-lg font-bold">
        {gym.letter} · {GYM_PLANS[gym.letter].title}
        <button
          type="button"
          onClick={lock.toggle}
          className="flex h-11 w-11 items-center justify-center text-muted-foreground hover:text-foreground"
          aria-label={lock.locked ? "Habilitar cambios en este entrenamiento" : "Bloquear este entrenamiento"}
          title="Bloquear o habilitar cambios (E)"
        >
          {lock.locked ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}
        </button>
      </span>
      <span className="min-w-12 text-right text-sm text-muted-foreground">{right}</span>
    </div>
  );
}

function FloorTag({ floor }: { floor: string }) {
  return (
    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
      {floor}
    </span>
  );
}

function DeleteButton({ day, onDelete }: { day: FreeTrainingDay; onDelete: (dayId: string) => void }) {
  return (
    <Button variant="ghost" className="w-full text-muted-foreground" onClick={() => onDelete(day.id)}>
      <Trash2 className="mr-1 h-4 w-4" /> Borrar este entrenamiento
    </Button>
  );
}

function Overview({ day, gym, freeTrainingDays, act, onDelete, onBack }: ScreenProps) {
  const inARow = gymDaysInARowBefore(freeTrainingDays, day.date) + 1;
  const tired = gym.tiredLegs === true;
  const now = () => new Date().toISOString();
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-24 pt-6">
      <Header gym={gym} onBack={onBack} />
      {inARow >= 2 && (
        <div className="space-y-2 rounded-xl border-2 border-primary p-3 text-sm">
          <p>
            <strong>{inARow} días de gym seguidos.</strong>{" "}
            {inARow === 2
              ? "Los ejercicios 1 y 2 van sin subir de peso."
              : inARow === 3
                ? "Conviene la sesión mínima: calentamiento y ejercicios 1 y 2. Cuenta como sesión."
                : "Conviene descansar hoy."}
          </p>
          {inARow >= 3 && (
            <Button variant="outline" className="h-11 w-full"
              onClick={() => act(startMinimumSession(day, now()), "Empezaste la sesión mínima")}>
              Empezar la mínima (1 y 2)
            </Button>
          )}
        </div>
      )}
      {gym.lightWeek != null && (
        <button
          type="button"
          role="switch"
          aria-checked={gym.lightWeek}
          onClick={() => act(setLightWeek(day, !gym.lightWeek, freeTrainingDays), gym.lightWeek ? "Entrenamiento normal" : "Semana liviana")}
          className={cn("flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border-2 p-3 text-left text-sm", gym.lightWeek ? "border-primary bg-primary/10" : "border-input")}
        >
          <span>
            <strong className="block">Semana liviana</strong>
            <span className="text-muted-foreground">
              Te la ganaste con {WEEKS_FOR_LIGHT} semanas seguidas: 2 series en vez de 3 y sin subir. Tocá para entrenar normal.
            </span>
          </span>
          <strong>{gym.lightWeek ? "Sí" : "No"}</strong>
        </button>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={tired}
        onClick={() => act(setTiredLegs(day, !tired, freeTrainingDays), tired ? "Piernas normales" : "Piernas cargadas")}
        className={cn("flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border-2 p-3 text-left text-sm", tired ? "border-primary bg-primary/10" : "border-input")}
      >
        <span>
          <strong className="block">Piernas cargadas o fútbol cerca</strong>
          <span className="text-muted-foreground">Una serie menos de piernas y sin subir. No cambia la próxima.</span>
        </span>
        <strong>{tired ? "Sí" : "No"}</strong>
      </button>
      <div className="rounded-xl bg-muted/60 p-3 text-sm">
        <strong>Calentamiento (5').</strong> {WARM_UP_TEXT} Aproximación del 1 y del 2: te la calculo en kg en cada uno.
      </div>
      <ol className="space-y-2">
        {GYM_PLANS[gym.letter].slots.map((slot, index) => {
          const log = gym.slots[slot.id];
          if (log == null) return null;
          const movement = movementOf(slot, log);
          return (
            <li key={slot.id} className="rounded-xl border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  {index + 1}. {movement.label}
                </span>
                <FloorTag floor={movement.floor} />
              </div>
              <div className="text-sm">
                {targetText(log.target, movement)} · descanso {restText(movement.restSeconds)}
              </div>
              <div className="text-xs text-muted-foreground">
                Ocupado → {slot.alternative != null ? `${slot.alternative.label} (${slot.alternative.floor})` : slot.ifBusy}
              </div>
            </li>
          );
        })}
      </ol>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {SESSION_RULES.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      <Button size="lg" className="w-full" onClick={() => act(startSession(day, now()), "Empezaste el entrenamiento")}>
        Empezar
      </Button>
      <DeleteButton day={day} onDelete={onDelete} />
    </div>
  );
}

/**
 * Keeps the screen on while a session is in progress, so the rest timer is
 * there when you look at the phone (iPhone home-screen apps need iOS 18.4+).
 * The lock drops when the app is hidden; it is asked for again on return.
 */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const request = () => {
      if (document.visibilityState !== "visible" || (lock != null && !lock.released)) return;
      navigator.wakeLock
        .request("screen")
        .then((sentinel) => {
          if (cancelled) void sentinel.release();
          else lock = sentinel;
        })
        .catch(() => {
          // Low battery mode or an unsupported browser: the screen just locks as usual.
        });
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, [active]);
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** «9 dic» from "2026-12-09". */
function shortDay(date: string): string {
  const [, month, dayOfMonth] = date.split("-").map(Number);
  return `${dayOfMonth} ${MONTHS[month - 1]}`;
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function setText(set: { weight: number; reps: number }): string {
  return set.weight > 0 ? `${formatWeight(set.weight)} × ${set.reps}` : `${set.reps} reps`;
}

/** A set already logged: tap to correct its weight and reps, or delete it. */
function LoggedSet({
  index,
  set,
  met,
  note,
  onSave,
  onNote,
  onRemove,
}: {
  index: number;
  set: { weight: number; reps: number };
  /** Reached the target's reps and weight: green. Short of it: rose. */
  met: boolean;
  note: string;
  onSave: (set: { weight: number; reps: number }) => void;
  onNote: (note: string) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className={cn(
          "flex w-full flex-col rounded-lg px-3 py-3 text-left",
          met ? MET.fill : UNDER.fill,
        )}
        aria-label={`Corregir serie ${index + 1}`}
      >
        <span className="flex w-full items-center justify-between">
          <span>
            Serie {index + 1}
            {!met && <span className={cn("ml-2 text-xs", UNDER.text)}>debajo de la meta</span>}
          </span>
          <span className="flex items-center gap-2 font-semibold">
            {setText(set)}
            <Check className={cn("h-5 w-5", met ? MET.text : UNDER.text)} />
          </span>
        </span>
        {note !== "" && <span className="mt-1 text-xs text-muted-foreground">{note}</span>}
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-green-600/50 px-2 py-2">
    <div className="flex items-center gap-2">
      <span className="shrink-0 whitespace-nowrap pr-1 text-sm">Serie {index + 1}</span>
      <NumberField label="Peso de la serie" value={set.weight} className="w-16 py-1 text-lg"
        onCommit={(weight) => onSave({ ...set, weight: weight ?? 0 })} />
      <span className="text-sm text-muted-foreground">×</span>
      <NumberField label="Reps de la serie" integer value={set.reps} className="w-12 py-1 text-lg"
        onCommit={(reps) => onSave({ ...set, reps: reps ?? 0 })} />
      <Button variant="ghost" size="icon" aria-label="Borrar serie" onClick={onRemove}>
        <Trash2 className="h-4 w-4" />
      </Button>
      <Button className="h-11" onClick={() => setEditing(false)}>
        Listo
      </Button>
    </div>
    <NoteField value={note} label="Nota de la serie" placeholder="Por qué salió así, cómo se sintió…" onCommit={onNote} />
    </div>
  );
}

type SwitchState = { choice: GymChoice; customName?: string; step: "name" | "confirm" };

/** Picking another exercise by name, and, when sets were already logged, where those sets belong. */
function SwitchPanel({
  state,
  current,
  setCount,
  suggestions,
  options,
  targetLabel,
  onName,
  onConfirm,
  onCancel,
}: {
  state: SwitchState;
  current: string;
  setCount: number;
  suggestions: string[];
  /** This exercise's own short list: the plan's movements, what was done here before, and similar ones. */
  options: { label: string; note: string; run: () => void }[];
  targetLabel: (choice: GymChoice, customName?: string) => string;
  onName: (name: string) => void;
  onConfirm: (moveSets: boolean) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(state.customName ?? "");
  const [typing, setTyping] = useState(options.length === 0);
  if (state.step === "name") {
    const submit = () => {
      if (text.trim() !== "") onName(text.trim());
    };
    return (
      <div className="space-y-2 rounded-xl border p-3">
        <p className="text-sm font-medium">¿Qué hacés en lugar de {current.toLowerCase()}?</p>
        {options.length > 0 && (
          <ul className="space-y-1.5">
            {options.map((option) => (
              <li key={option.label}>
                <button type="button" onClick={option.run}
                  className="flex w-full items-baseline justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm">
                  <span>{option.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{option.note}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {!typing ? (
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setTyping(true)}>
              Otro distinto…
            </Button>
            <Button variant="ghost" onClick={onCancel}>
              Cancelar
            </Button>
          </div>
        ) : (
          <>
        <label className="block text-xs text-muted-foreground" htmlFor="other-exercise">
          Cualquier otro ejercicio, por nombre:
        </label>
        <input
          id="other-exercise"
          list="other-exercise-names"
          value={text}
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          placeholder="Nombre del ejercicio"
          className="w-full rounded-lg border bg-background px-3 py-2"
        />
        <datalist id="other-exercise-names">
          {[...new Set(suggestions)].sort().map((suggestion) => (
            <option key={suggestion} value={suggestion} />
          ))}
        </datalist>
        <p className="text-xs text-muted-foreground">
          Con el mismo nombre que la vez pasada, sigue su progresión; si es nuevo, la primera vez elegís el peso.
        </p>
        <div className="flex gap-2">
          <Button className="flex-1" disabled={text.trim() === ""} onClick={submit}>
            Usar este
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
          </>
        )}
      </div>
    );
  }
  const target = targetLabel(state.choice, state.customName);
  return (
    <div className="space-y-2 rounded-xl border border-amber-500/60 p-3">
      <p className="text-sm">
        Ya anotaste {setCount} {setCount === 1 ? "serie" : "series"} en {current}. ¿Eran de {target}?
      </p>
      <Button className="h-auto w-full whitespace-normal py-2" onClick={() => onConfirm(true)}>
        Sí, pasarlas
      </Button>
      <Button variant="outline" className="h-auto w-full whitespace-normal py-2" onClick={() => onConfirm(false)}>
        No, dejarlas donde están
      </Button>
      <Button variant="ghost" className="w-full" onClick={onCancel}>
        Cancelar
      </Button>
    </div>
  );
}

/** Every exercise of the session at a glance: what's done (green, rose if short), skipped, left, and which one is now. */
function SessionMap({
  day,
  gym,
  current,
  onPick,
}: {
  day: FreeTrainingDay;
  gym: GymSessionLog;
  current: string | null;
  onPick: (slotId: string, label: string) => void;
}) {
  return (
    <ol className="grid grid-cols-3 gap-1.5">
      {GYM_PLANS[gym.letter].slots.map((slot, index) => {
        const log = gym.slots[slot.id];
        if (log == null) return null;
        const label = movementOf(slot, log).label.split(/[(,]/)[0].trim();
        const outcome = slotOutcome(day, slot.id);
        const isCurrent = slot.id === current;
        const state =
          isCurrent ? "ahora" : log.status === "done" ? (outcome === "met" ? "hecho" : "por debajo") : log.status === "skipped" ? "salteado" : outcome === "none" ? "falta" : "a medias";
        return (
          <li key={slot.id}>
            <button
              type="button"
              disabled={isCurrent}
              onClick={() => onPick(slot.id, label)}
              aria-label={`${index + 1}. ${label}: ${state}`}
              className={cn(
                "flex h-full w-full flex-col items-start rounded-lg border px-2 py-1.5 text-left",
                isCurrent && "border-2 border-primary",
                !isCurrent && log.status === "done" && outcome === "met" && cn(MET.border, MET.fill),
                !isCurrent && log.status === "done" && outcome === "under" && cn(UNDER.border, UNDER.fill),
                !isCurrent && log.status !== "done" && outcome !== "none" && "border-dashed border-muted-foreground/50",
                !isCurrent && log.status === "skipped" && outcome === "none" && "opacity-50",
              )}
            >
              <span className="flex w-full items-center justify-between text-[11px] text-muted-foreground">
                <span>{index + 1}</span>
                <span className={cn("flex items-center gap-0.5", state === "hecho" && MET.text, state === "por debajo" && UNDER.text, state === "ahora" && "font-semibold text-primary")}>
                  {log.status === "done" && !isCurrent && <Check className="h-3 w-3" />}
                  {state}
                </span>
              </span>
              <span className={cn("line-clamp-2 text-xs leading-tight", log.status === "skipped" && "line-through")}>{label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Step({ day, gym, freeTrainingDays, exercises, onUpdate, act, onAddExercises, onSetExerciseSetup, onDelete, onBack }: ScreenProps) {
  const slotId = gym.queue[0];
  const planSlot = slotById(gym.letter, slotId);
  const log = gym.slots[slotId];
  const recent = log == null ? [] : recentSetsForExercise(log.exerciseId, freeTrainingDays, day.id, 2);
  const lastNotes = log == null ? null : lastNotesForExercise(log.exerciseId, freeTrainingDays, day.id);
  const rest = useRestRemaining(day.id, slotId);
  const [repsDraft, setRepsDraft] = useState<Record<number, number>>({});
  const [switching, setSwitching] = useState<SwitchState | null>(null);
  useEffect(() => {
    setRepsDraft({});
    setSwitching(null);
  }, [slotId, log?.choice, log?.customName]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [slotId]);

  const done = setsForSlot(day, slotId);
  const setNotes = setNotesForSlot(day, slotId);
  const order = useMemo(() => GYM_PLANS[gym.letter].slots.map((slot) => slot.id), [gym.letter]);
  if (planSlot == null || log == null) return null;

  const movement = movementOf(planSlot, log);
  const now = () => new Date().toISOString();
  const position = order.indexOf(slotId) + 1;
  const doneCount = Object.values(gym.slots).filter((slot) => slot.status === "done").length;
  const approach = movement.barbell ? approachSets(log.weight) : [];
  const step = movement.increment > 0 ? movement.increment : 2.5;
  const setCount = Math.max(log.target.reps.length, done.length);
  const allDone = done.length >= log.target.reps.length;
  const name = movement.label;
  const plan = planSlot;

  function switchTo(choice: GymChoice, customName?: string, moveSets = false) {
    const result = chooseMovement(day, slotId, choice, freeTrainingDays, exercises, now(), { customName, moveSets });
    if (result.newExercises.length > 0) onAddExercises(result.newExercises);
    setSwitching(null);
    const to = movementFor(plan, choice, customName).label;
    act(result.day, choice === "primary" ? `Volviste a ${to}` : `Cambiaste a ${to}${moveSets ? " (con las series)" : ""}`);
  }

  /** With sets already logged, ask whether they belong to the new exercise; otherwise switch now. */
  function ask(choice: GymChoice, customName?: string) {
    if (done.length === 0) switchTo(choice, customName);
    else setSwitching({ choice, customName, step: "confirm" });
  }

  function markSet(index: number) {
    const reps = repsDraft[index] ?? log.target.reps[index] ?? log.target.reps[log.target.reps.length - 1];
    act(logSet(day, slotId, { weight: log.weight ?? 0, reps }), `Serie ${index + 1} anotada`);
    startRest(day.id, slotId, movement.restSeconds);
  }

  function leave(next: FreeTrainingDay, label: string) {
    stopRest();
    act(next, label);
  }

  const switchOptions: { label: string; note: string; run: () => void }[] = [];
  if (log.choice !== "primary") switchOptions.push({ label: plan.primary.label, note: "del plan", run: () => ask("primary") });
  if (plan.alternative != null && log.choice !== "alternative") {
    switchOptions.push({ label: plan.alternative.label, note: "alternativa del plan", run: () => ask("alternative") });
  }
  for (const past of pastChoicesForSlot(freeTrainingDays, gym.letter, slotId)) {
    if (past.choice !== "custom" || past.customName == null) continue;
    if (log.choice === "custom" && log.customName === past.customName) continue;
    const name = past.customName;
    switchOptions.push({ label: name, note: `lo hiciste el ${format(parseISO(past.date), "d MMM", { locale: es })}`, run: () => ask("custom", name) });
  }
  const offered = new Set([movement.name, movement.label, ...switchOptions.map((option) => option.label)].map(normalizeName));
  for (const name of plan.similar) {
    if (offered.has(normalizeName(name))) continue;
    offered.add(normalizeName(name));
    switchOptions.push({ label: name, note: "parecido", run: () => ask("custom", name) });
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-24 pt-6">
      <Header gym={gym} onBack={onBack} right={`${doneCount}/${order.length}`} />
      <SessionMap day={day} gym={gym} current={slotId}
        onPick={(id, label) => leave(doNow(day, id, now()), `${label}: ahora`)} />

      {rest != null && (
        <button
          type="button"
          onClick={stopRest}
          className={cn(
            // Stays in view while you scroll down to the sets.
            "sticky top-[calc(env(safe-area-inset-top)+0.5rem)] z-20 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl py-2 text-lg font-semibold tabular-nums shadow-lg shadow-black/50",
            rest > 0 ? "bg-muted" : "bg-green-600 text-white",
          )}
        >
          <Timer className="h-5 w-5" />
          {rest > 0 ? `Descanso ${clock(rest)}` : allDone ? "Listo: al siguiente" : "Listo: siguiente serie"}
        </button>
      )}

      <div className="space-y-3 rounded-xl border-2 border-primary p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">
            {position}. {log.choice === "alternative" ? "Alternativa" : "Andá a"}
          </span>
          <FloorTag floor={movement.floor} />
        </div>
        <h2 className="text-2xl font-bold leading-tight">{name}</h2>
        <div className="text-base">
          <strong>{targetText(log.target, movement)}</strong> · descanso {restText(movement.restSeconds)}
        </div>
        <p className="text-xs text-muted-foreground">{log.target.reason}</p>
        {recent.length > 0 && (
          <div className="text-sm">
            <span className="text-xs text-muted-foreground">{recent.length === 1 ? "La última vez" : "Las últimas dos veces"}</span>
            {recent.map((session) => (
              <p key={session.date + session.letter} className="tabular-nums">
                {shortDay(session.date)} ({session.letter}): {setsSummary(session.sets)}
              </p>
            ))}
          </div>
        )}
        {lastNotes != null && (
          <div className="rounded-lg bg-muted/60 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Anotaste la vez pasada ({shortDay(lastNotes.date)}):</span>
            {lastNotes.notes.map((note) => <p key={note}>{note}</p>)}
          </div>
        )}
        {movement.cue != null && <p className="text-sm">{movement.cue}</p>}
        <NoteField key={`setup-${log.exerciseId}`} value={exercises[log.exerciseId]?.setup} label="Ajuste de la máquina (queda para la próxima)"
          placeholder="Asiento en 3, eje de arriba en el pin 4…"
          onCommit={(setup) => onSetExerciseSetup(log.exerciseId, setup)} />
        <NoteField key={`note-${slotId}`} value={log.note} label="Nota del ejercicio" placeholder="El banco se movía, dos barras en el rack…"
          onCommit={(note) => onUpdate(setSlotNote(day, slotId, note))} />

        {approach.length > 0 && (
          <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
            Aproximación: {approach.map((set) => `${formatWeight(set.weight)}×${set.reps}`).join(" · ")}
          </div>
        )}

        <div className="flex items-center justify-between rounded-lg border px-2 py-1">
          <Button variant="ghost" size="icon" aria-label="Menos peso"
            onClick={() => onUpdate(setWorkingWeight(day, slotId, Math.max(0, (log.weight ?? 0) - step)))}>
            <Minus className="h-5 w-5" />
          </Button>
          <span className="flex items-baseline gap-1">
            <NumberField label="Peso" value={log.weight} className="w-24 py-1 text-2xl"
              onCommit={(weight) => onUpdate(setWorkingWeight(day, slotId, weight))} />
            <span className="text-sm text-muted-foreground">kg{movement.weightNote ? ` ${movement.weightNote}` : ""}</span>
          </span>
          <Button variant="ghost" size="icon" aria-label="Más peso"
            onClick={() => onUpdate(setWorkingWeight(day, slotId, (log.weight ?? 0) + step))}>
            <Plus className="h-5 w-5" />
          </Button>
        </div>
        <p className="-mt-1 text-center text-[11px] text-muted-foreground">Tocá el número para escribir el peso que quieras.</p>

        <ul className="space-y-2">
          {Array.from({ length: setCount }, (_, index) => {
            const logged = done[index];
            if (logged != null) {
              return (
                <li key={index}>
                  <LoggedSet
                    index={index}
                    set={logged}
                    met={setMeetsTarget(log.target, logged, index)}
                    note={setNotes[index] ?? ""}
                    onNote={(note) => onUpdate(setSetNote(day, slotId, index, note))}
                    onSave={(set) => act(updateSet(day, slotId, index, set), `Serie ${index + 1} corregida`)}
                    onRemove={() => act(removeSet(day, slotId, index), `Borraste la serie ${index + 1}`)}
                  />
                </li>
              );
            }
            const reps = repsDraft[index] ?? log.target.reps[index];
            const isNext = index === done.length;
            return (
              <li key={index} className={cn("flex items-center gap-1 rounded-lg border px-2 py-1", !isNext && "opacity-50")}>
                <span className="shrink-0 whitespace-nowrap pr-1 text-sm">Serie {index + 1}</span>
                <Button variant="ghost" size="icon" aria-label="Una rep menos" disabled={!isNext}
                  onClick={() => setRepsDraft({ ...repsDraft, [index]: Math.max(0, reps - 1) })}>
                  <Minus className="h-4 w-4" />
                </Button>
                <NumberField label={`Reps de la serie ${index + 1}`} integer value={reps} className="w-12 py-1 text-xl"
                  onCommit={(value) => setRepsDraft({ ...repsDraft, [index]: value ?? reps })} />
                <Button variant="ghost" size="icon" aria-label="Una rep más" disabled={!isNext}
                  onClick={() => setRepsDraft({ ...repsDraft, [index]: reps + 1 })}>
                  <Plus className="h-4 w-4" />
                </Button>
                <Button className="ml-auto" disabled={!isNext || log.weight == null} onClick={() => markSet(index)}>
                  <Check className="mr-1 h-4 w-4" /> Hecha
                </Button>
              </li>
            );
          })}
        </ul>
        {log.weight == null && <p className="text-sm text-amber-600">Poné el peso para anotar las series.</p>}

        <Button size="lg" className="w-full" variant={allDone ? "default" : "outline"}
          onClick={() => leave(completeSlot(day, slotId, now()), `Terminaste ${name}`)}>
          {allDone ? "Siguiente ejercicio" : "Terminé este ejercicio"} <ChevronRight className="ml-1 h-5 w-5" />
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {planSlot.alternative != null && log.choice !== "alternative" ? (
          <Button variant="outline" className="h-auto flex-col whitespace-normal py-2 text-center" onClick={() => ask("alternative")}>
            <Repeat className="h-4 w-4" />
            <span className="text-xs">Ocupado: {planSlot.alternative.label.toLowerCase()}</span>
          </Button>
        ) : log.choice !== "primary" ? (
          <Button variant="outline" className="h-auto flex-col whitespace-normal py-2 text-center" onClick={() => ask("primary")}>
            <Repeat className="h-4 w-4" />
            <span className="text-xs">Volver a {planSlot.primary.label.toLowerCase()}</span>
          </Button>
        ) : (
          <div className="flex items-center rounded-lg border border-dashed p-2 text-center text-[11px] text-muted-foreground">
            {planSlot.ifBusy}
          </div>
        )}
        <Button variant="outline" className="h-auto flex-col py-2"
          onClick={() => setSwitching(switching == null ? { choice: "custom", step: "name" } : null)}>
          <PenLine className="h-4 w-4" />
          <span className="text-xs">Otro ejercicio</span>
        </Button>
        <Button variant="outline" className="h-auto flex-col py-2" disabled={gym.queue.length < 2}
          onClick={() => leave(doLater(day, slotId, now()), `${name}: más tarde`)}>
          <ArrowDown className="h-4 w-4" />
          <span className="text-xs">Más tarde</span>
        </Button>
        <Button variant="outline" className="h-auto flex-col py-2"
          onClick={() => leave(skipSlot(day, slotId, now()), `Salteaste ${name}`)}>
          <SkipForward className="h-4 w-4" />
          <span className="text-xs">Saltear</span>
        </Button>
      </div>

      {switching != null && (
        <SwitchPanel
          state={switching}
          current={name}
          setCount={done.length}
          suggestions={Object.values(exercises).map((exercise) => exercise.name)}
          options={switchOptions}
          targetLabel={(choice, customName) => movementFor(plan, choice, customName).label}
          onName={(customName) => ask("custom", customName)}
          onConfirm={(moveSets) => switchTo(switching.choice, switching.customName, moveSets)}
          onCancel={() => setSwitching(null)}
        />
      )}

      {log.choice !== "primary" && (
        <p className="text-xs text-muted-foreground">Original: {planSlot.primary.label} ({planSlot.primary.floor}).</p>
      )}

      <SlotList day={day} gym={gym} current={slotId} act={(next, label) => leave(next, label)} />

      <Button variant="ghost" className="w-full text-muted-foreground"
        onClick={() => leave(finishSession(day, now()), "Terminaste el entrenamiento")}>
        Terminar el entrenamiento acá
      </Button>
      <DeleteButton day={day} onDelete={onDelete} />
    </div>
  );
}

/** Everything but the current exercise: what's next, what was skipped, what's done; each can be changed. */
function SlotList({
  day,
  gym,
  current,
  act,
}: {
  day: FreeTrainingDay;
  gym: GymSessionLog;
  current: string;
  act: (next: FreeTrainingDay, label: string) => void;
}) {
  const now = () => new Date().toISOString();
  const pending = gym.queue.filter((id) => id !== current);
  const skipped = Object.values(gym.slots).filter((slot) => slot.status === "skipped").map((slot) => slot.slotId);
  const finished = Object.values(gym.slots).filter((slot) => slot.status === "done").map((slot) => slot.slotId);

  const row = (slotId: string, actions: { label: string; run: () => void }[], note?: string) => {
    const slot = slotById(gym.letter, slotId);
    const log = gym.slots[slotId];
    if (slot == null || log == null) return null;
    const movement = movementOf(slot, log);
    const sets = setsForSlot(day, slotId);
    return (
      <li key={slotId} className="flex items-center justify-between gap-2 py-1 pl-3">
        <span className="min-w-0 text-sm">
          {movement.label} <FloorTag floor={movement.floor} />
          {note != null && <span className="block text-xs text-muted-foreground">{note}</span>}
          {note == null && (
            <span className={cn("block text-xs tabular-nums", log.status === "done" && slotOutcome(day, slotId) === "under" ? UNDER.text : "text-muted-foreground")}>
              {sets.length > 0
                ? sets.map(setText).join(", ")
                : targetText({ ...log.target, weight: log.weight ?? log.target.weight }, movement)}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-stretch">
          {actions.map((action) => (
            <button key={action.label} type="button" onClick={action.run} className="min-h-11 px-3 text-right text-sm font-medium text-primary">
              {action.label}
            </button>
          ))}
        </span>
      </li>
    );
  };
  const nameOf = (slotId: string) => {
    const slot = slotById(gym.letter, slotId);
    const log = gym.slots[slotId];
    return slot == null || log == null ? slotId : movementOf(slot, log).label;
  };

  return (
    <div className="space-y-3">
      {pending.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-muted-foreground">Después</p>
          <ul className="divide-y rounded-xl border">
            {pending.map((id) =>
              row(id, [{ label: "Hacer ahora", run: () => act(doNow(day, id, now()), `${nameOf(id)}: ahora`) }]),
            )}
          </ul>
        </div>
      )}
      {skipped.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-muted-foreground">Salteados</p>
          <ul className="divide-y rounded-xl border">
            {skipped.map((id) =>
              row(id, [
                { label: "Hacer ahora", run: () => act(doNow(day, id, now()), `${nameOf(id)}: ahora`) },
                { label: "Volver a la lista", run: () => act(backToList(day, id, now()), `${nameOf(id)} volvió a la lista`) },
              ]),
            )}
          </ul>
        </div>
      )}
      {finished.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-muted-foreground">Hechos</p>
          <ul className="divide-y rounded-xl border">
            {finished.map((id) =>
              row(id, [{ label: "Corregir", run: () => act(doNow(day, id, now()), `Corrigiendo ${nameOf(id)}`) }]),
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

function Summary({ day, gym, act, onUpdate, onDelete, onBack }: ScreenProps) {
  const slots = slotsInDoneOrder(day)
    .map((id) => slotById(gym.letter, id))
    .filter((slot): slot is GymSlot => slot != null);
  const at = () => new Date().toISOString();
  const { locked } = useContext(LockContext);
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-24 pt-6">
      <Header gym={gym} onBack={onBack} />
      <p className="text-lg font-semibold">
        {gym.finishedAt != null ? "Entrenamiento terminado" : locked ? "Entrenamiento sin terminar" : "No queda nada en la lista"}
        <span className="block text-sm font-normal text-muted-foreground">
          {capitalize(format(parseISO(day.date), "EEEE d 'de' MMMM", { locale: es }))}
        </span>
      </p>
      <ul className="divide-y rounded-xl border">
        {slots.map((slot, index) => {
          const log = gym.slots[slot.id];
          if (log == null) return null;
          const movement = movementOf(slot, log);
          const sets = setsForSlot(day, slot.id);
          const setNotes = setNotesForSlot(day, slot.id);
          const outcome = slotOutcome(day, slot.id);
          return (
            <li key={slot.id}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left disabled:cursor-default"
                disabled={locked}
                onClick={() =>
                  act(doNow(gym.finishedAt != null ? reopenSession(day, at()) : day, slot.id, at()), `Volviste a ${movement.label}`)
                }
              >
                <div className="flex justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {index + 1}. {movement.label}
                  </span>
                  <span className={cn(log.status === "done" ? (outcome === "under" ? UNDER.text : MET.text) : "text-muted-foreground")}>
                    {log.status === "done"
                      ? outcome === "under" ? "hecho, debajo de la meta" : "hecho"
                      : sets.length > 0
                        ? `${sets.length} de ${log.target.reps.length} series`
                        : log.status === "skipped"
                          ? "salteado"
                          : "sin hacer"}
                  </span>
                </div>
                {sets.length > 0 && (
                  <div className="text-xs text-muted-foreground">{sets.map(setText).join(", ")}</div>
                )}
                {log.note != null && <div className="mt-0.5 text-xs italic text-muted-foreground">{log.note}</div>}
                {setNotes.map((note, i) =>
                  note === "" ? null : (
                    <div key={i} className="text-xs italic text-muted-foreground">
                      Serie {i + 1}: {note}
                    </div>
                  ),
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {locked ? (
        <>
          <p className="text-xs text-muted-foreground">
            En el orden en que los hiciste. Bloqueado: para cambiar algo, tocá el candado de arriba (o la tecla E).
          </p>
          {gym.note != null && <p className="rounded-lg border px-3 py-2 text-sm">{gym.note}</p>}
          <Button size="lg" className="w-full" onClick={onBack}>
            Listo
          </Button>
        </>
      ) : (
        <>
        <p className="text-xs text-muted-foreground">En el orden en que los hiciste. Tocá uno para volver a hacerlo o corregirlo.</p>
        <NoteField value={gym.note} label="Nota del entrenamiento" placeholder="Cómo te sentiste, qué cambiar la próxima…"
          onCommit={(note) => onUpdate(setSessionNote(day, note))} />
        {gym.finishedAt == null ? (
          <Button size="lg" className="w-full" onClick={() => act(finishSession(day, at()), "Terminaste el entrenamiento")}>
            Terminar
          </Button>
        ) : (
          <Button size="lg" className="w-full" onClick={onBack}>
            Listo
          </Button>
        )}
        {gym.finishedAt != null && (
          <Button variant="ghost" className="w-full text-muted-foreground"
            onClick={() => act(reopenSession(day, at()), "Reabriste el entrenamiento")}>
            Reabrir para seguir anotando
          </Button>
        )}
          <DeleteButton day={day} onDelete={onDelete} />
        </>
      )}
    </div>
  );
}
