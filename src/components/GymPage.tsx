import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowLeft,
  Check,
  ChevronRight,
  Minus,
  Plus,
  Repeat,
  SkipForward,
  Timer,
  Trash2,
  Undo2,
} from "lucide-react";
import type { ExerciseDefinition, FreeTrainingDay, GymLetter, GymSessionLog } from "../types";
import {
  GYM_PLANS,
  SESSION_RULES,
  WARM_UP_TEXT,
  WEEKLY_TARGET,
  movementFor,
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
  gymLogOf,
  logSet,
  nextLetter,
  openGymDay,
  removeSet,
  reopenSession,
  restText,
  sessionsThisWeek,
  setWorkingWeight,
  setsForSlot,
  skipSlot,
  startSession,
  targetText,
  updateSet,
} from "../gym/gymSession";
import { formatWeight } from "../trainingText";
import { formatTrainingDate, localDateString } from "../trainingDate";
import { Button } from "./ui/button";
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

export function GymHome({ freeTrainingDays, onStart, onOpen, onDelete, onHistory }: GymHomeProps) {
  const today = localDateString();
  const next = nextLetter(freeTrainingDays);
  const weekCount = sessionsThisWeek(freeTrainingDays, today);
  const open = openGymDay(freeTrainingDays);
  const openGym = open == null ? null : gymLogOf(open);

  return (
    <div className="mx-auto max-w-lg space-y-5 px-4 pb-28 pt-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold">Gym</h1>
        <button type="button" onClick={onHistory} className="text-sm text-muted-foreground">
          Semana: <strong className="text-foreground">{weekCount} de {WEEKLY_TARGET}</strong>
        </button>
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
          <button
            type="button"
            aria-label="Borrar este entrenamiento"
            onClick={() => onDelete(open.id)}
            className="border-l border-primary/40 px-4 text-muted-foreground"
          >
            <Trash2 className="h-5 w-5" />
          </button>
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
  onDelete: (dayId: string) => void;
  onBack: () => void;
}

interface UndoEntry {
  label: string;
  previous: FreeTrainingDay;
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
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);
  useEffect(() => {
    setUndoStack([]);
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
    <>
      {screen === "overview" && <Overview {...screenProps} />}
      {screen === "summary" && <Summary {...screenProps} />}
      {screen === "step" && <Step {...screenProps} />}
      {last != null && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3 backdrop-blur-sm">
          <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
            <span className="truncate text-sm">{last.label}</span>
            <Button variant="outline" size="sm" onClick={undo}>
              <Undo2 className="mr-1 h-4 w-4" /> Deshacer
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

function Header({ gym, onBack, right }: { gym: GymSessionLog; onBack: () => void; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Gym
      </button>
      <span className="text-lg font-bold">
        {gym.letter} · {GYM_PLANS[gym.letter].title}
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

function Overview({ day, gym, act, onDelete, onBack }: ScreenProps) {
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-24 pt-6">
      <Header gym={gym} onBack={onBack} />
      <div className="rounded-xl bg-muted/60 p-3 text-sm">
        <strong>Calentamiento (5').</strong> {WARM_UP_TEXT} Aproximación del 1 y del 2: te la calculo en kg en cada uno.
      </div>
      <ol className="space-y-2">
        {GYM_PLANS[gym.letter].slots.map((slot, index) => {
          const log = gym.slots[slot.id];
          if (log == null) return null;
          const movement = movementFor(slot, log.choice);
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
      <Button size="lg" className="w-full" onClick={() => act(startSession(day, new Date().toISOString()), "Empezaste el entrenamiento")}>
        Empezar
      </Button>
      <DeleteButton day={day} onDelete={onDelete} />
    </div>
  );
}

function useRestTimer() {
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endsAt == null) return;
    const id = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= endsAt) {
        window.clearInterval(id);
        if (typeof navigator.vibrate === "function") navigator.vibrate([200, 100, 200]);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [endsAt]);
  const remaining = endsAt == null ? null : Math.max(0, Math.ceil((endsAt - now) / 1000));
  return {
    remaining,
    start: (seconds: number) => {
      setNow(Date.now());
      setEndsAt(Date.now() + seconds * 1000);
    },
    stop: () => setEndsAt(null),
  };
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
  onSave,
  onRemove,
}: {
  index: number;
  set: { weight: number; reps: number };
  onSave: (set: { weight: number; reps: number }) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="flex w-full items-center justify-between rounded-lg bg-green-600/15 px-3 py-3 text-left"
        aria-label={`Corregir serie ${index + 1}`}
      >
        <span>Serie {index + 1}</span>
        <span className="flex items-center gap-2 font-semibold">
          {setText(set)}
          <Check className="h-5 w-5 text-green-600" />
        </span>
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-lg border border-green-600/50 px-2 py-2">
      <span className="shrink-0 whitespace-nowrap pr-1 text-sm">Serie {index + 1}</span>
      <NumberField label="Peso de la serie" value={set.weight} className="w-16 py-1 text-lg"
        onCommit={(weight) => onSave({ ...set, weight: weight ?? 0 })} />
      <span className="text-sm text-muted-foreground">×</span>
      <NumberField label="Reps de la serie" integer value={set.reps} className="w-12 py-1 text-lg"
        onCommit={(reps) => onSave({ ...set, reps: reps ?? 0 })} />
      <Button variant="ghost" size="icon" aria-label="Borrar serie" onClick={onRemove}>
        <Trash2 className="h-4 w-4" />
      </Button>
      <Button size="sm" onClick={() => setEditing(false)}>
        Listo
      </Button>
    </div>
  );
}

function Step({ day, gym, freeTrainingDays, exercises, onUpdate, act, onAddExercises, onDelete, onBack }: ScreenProps) {
  const slotId = gym.queue[0];
  const planSlot = slotById(gym.letter, slotId);
  const log = gym.slots[slotId];
  const timer = useRestTimer();
  const [repsDraft, setRepsDraft] = useState<Record<number, number>>({});
  useEffect(() => {
    setRepsDraft({});
  }, [slotId, log?.choice]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [slotId]);

  const done = setsForSlot(day, slotId);
  const order = useMemo(() => GYM_PLANS[gym.letter].slots.map((slot) => slot.id), [gym.letter]);
  if (planSlot == null || log == null) return null;

  const movement = movementFor(planSlot, log.choice);
  const now = () => new Date().toISOString();
  const position = order.indexOf(slotId) + 1;
  const doneCount = Object.values(gym.slots).filter((slot) => slot.status === "done").length;
  const approach = movement.barbell ? approachSets(log.weight) : [];
  const step = movement.increment > 0 ? movement.increment : 2.5;
  const setCount = Math.max(log.target.reps.length, done.length);
  const allDone = done.length >= log.target.reps.length;
  const name = movement.label;
  const plan = planSlot;

  function switchTo(choice: "primary" | "alternative") {
    const result = chooseMovement(day, slotId, choice, freeTrainingDays, exercises, now());
    if (result.newExercises.length > 0) onAddExercises(result.newExercises);
    act(result.day, choice === "alternative" ? `Cambiaste a ${movementFor(plan, "alternative").label}` : `Volviste a ${plan.primary.label}`);
  }

  function markSet(index: number) {
    const reps = repsDraft[index] ?? log.target.reps[index] ?? log.target.reps[log.target.reps.length - 1];
    act(logSet(day, slotId, { weight: log.weight ?? 0, reps }), `Serie ${index + 1} anotada`);
    timer.start(movement.restSeconds);
  }

  function leave(next: FreeTrainingDay, label: string) {
    timer.stop();
    act(next, label);
  }

  const rest = timer.remaining;

  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-24 pt-6">
      <Header gym={gym} onBack={onBack} right={`${doneCount}/${order.length}`} />

      {rest != null && (
        <button
          type="button"
          onClick={timer.stop}
          className={cn(
            "flex w-full items-center justify-center gap-2 rounded-xl py-2 text-lg font-semibold",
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
        {movement.cue != null && <p className="text-sm">{movement.cue}</p>}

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

      <div className="grid grid-cols-3 gap-2">
        {planSlot.alternative != null ? (
          <Button variant="outline" className="h-auto flex-col py-2"
            onClick={() => switchTo(log.choice === "alternative" ? "primary" : "alternative")}>
            <Repeat className="h-4 w-4" />
            <span className="text-xs">{log.choice === "alternative" ? "Volver al original" : "Ocupado: alternativa"}</span>
          </Button>
        ) : (
          <div className="rounded-lg border border-dashed p-2 text-center text-[11px] text-muted-foreground">
            {planSlot.ifBusy}
          </div>
        )}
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

      {log.choice === "alternative" && planSlot.alternative != null && (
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
    const movement = movementFor(slot, log.choice);
    const sets = setsForSlot(day, slotId);
    return (
      <li key={slotId} className="flex items-center justify-between gap-2 px-3 py-2">
        <span className="min-w-0 text-sm">
          {movement.label} <FloorTag floor={movement.floor} />
          {note != null && <span className="block text-xs text-muted-foreground">{note}</span>}
          {note == null && (
            <span className="block text-xs tabular-nums text-muted-foreground">
              {sets.length > 0
                ? sets.map(setText).join(", ")
                : targetText({ ...log.target, weight: log.weight ?? log.target.weight }, movement)}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          {actions.map((action) => (
            <button key={action.label} type="button" onClick={action.run} className="text-xs font-medium text-primary">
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
    return slot == null || log == null ? slotId : movementFor(slot, log.choice).label;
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

function Summary({ day, gym, act, onDelete, onBack }: ScreenProps) {
  const slots: GymSlot[] = GYM_PLANS[gym.letter].slots;
  const at = () => new Date().toISOString();
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-24 pt-6">
      <Header gym={gym} onBack={onBack} />
      <p className="text-lg font-semibold">
        {gym.finishedAt != null ? "Entrenamiento terminado." : "No queda nada en la lista."} {formatTrainingDate(day.date)}
      </p>
      <ul className="divide-y rounded-xl border">
        {slots.map((slot) => {
          const log = gym.slots[slot.id];
          if (log == null) return null;
          const movement = movementFor(slot, log.choice);
          const sets = setsForSlot(day, slot.id);
          return (
            <li key={slot.id}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left"
                onClick={() =>
                  act(doNow(gym.finishedAt != null ? reopenSession(day, at()) : day, slot.id, at()), `Volviste a ${movement.label}`)
                }
              >
                <div className="flex justify-between gap-2 text-sm">
                  <span className="font-medium">{movement.label}</span>
                  <span className="text-muted-foreground">
                    {log.status === "done"
                      ? "hecho"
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
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">Tocá un ejercicio para volver a hacerlo o corregirlo.</p>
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
    </div>
  );
}
