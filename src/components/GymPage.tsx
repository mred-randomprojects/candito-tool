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
  chooseMovement,
  completeSlot,
  doLater,
  doNow,
  finishSession,
  gymLogOf,
  gymSessions,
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
} from "../gym/gymSession";
import { formatWeight } from "../trainingText";
import { formatTrainingDate, localDateString } from "../trainingDate";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";

// ------------------------------------------------------------------ home

interface GymHomeProps {
  freeTrainingDays: FreeTrainingDay[];
  onStart: (letter: GymLetter) => void;
  onOpen: (dayId: string) => void;
}

export function GymHome({ freeTrainingDays, onStart, onOpen }: GymHomeProps) {
  const today = localDateString();
  const next = nextLetter(freeTrainingDays);
  const weekCount = sessionsThisWeek(freeTrainingDays, today);
  const open = openGymDay(freeTrainingDays);
  const openGym = open == null ? null : gymLogOf(open);
  const recent = gymSessions(freeTrainingDays).slice(0, 8);

  return (
    <div className="mx-auto max-w-lg space-y-5 px-4 pb-28 pt-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold">Gym</h1>
        <span className="text-sm text-muted-foreground">
          Semana: <strong className="text-foreground">{weekCount} de {WEEKLY_TARGET}</strong>
        </span>
      </div>

      {open != null && openGym != null && (
        <button
          type="button"
          onClick={() => onOpen(open.id)}
          className="flex w-full items-center justify-between rounded-xl border-2 border-primary bg-primary/10 p-4 text-left"
        >
          <span>
            <span className="block text-lg font-semibold">
              Seguir {openGym.letter} · {GYM_PLANS[openGym.letter].title}
            </span>
            <span className="text-sm text-muted-foreground">
              {formatTrainingDate(open.date)} · faltan {openGym.queue.length}
            </span>
          </span>
          <ChevronRight className="h-5 w-5" />
        </button>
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

      {recent.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium text-muted-foreground">Últimas sesiones</p>
          <ul className="divide-y rounded-xl border">
            {recent.map((day) => {
              const gym = gymLogOf(day);
              if (gym == null) return null;
              return (
                <li key={day.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(day.id)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left"
                  >
                    <span>
                      <span className="font-semibold">{gym.letter}</span>
                      <span className="ml-2 text-sm text-muted-foreground">
                        {formatTrainingDate(day.date)}
                      </span>
                    </span>
                    <span className="text-sm text-muted-foreground">{sessionSummary(day, gym)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function sessionSummary(day: FreeTrainingDay, gym: GymSessionLog): string {
  const slots = Object.values(gym.slots);
  const done = slots.filter(
    (slot) => slot.status === "done" || setsForSlot(day, slot.slotId).length > 0,
  ).length;
  const alternatives = slots.filter((slot) => slot.choice === "alternative").length;
  return `${done}/${slots.length} hechos${alternatives > 0 ? ` · ${alternatives} alternativa${alternatives > 1 ? "s" : ""}` : ""}`;
}

// --------------------------------------------------------------- session

interface GymSessionPageProps {
  day: FreeTrainingDay;
  freeTrainingDays: FreeTrainingDay[];
  exercises: Record<string, ExerciseDefinition>;
  onUpdate: (day: FreeTrainingDay) => void;
  onAddExercises: (exercises: ExerciseDefinition[]) => void;
  onDiscard: (dayId: string) => void;
  onBack: () => void;
}

export function GymSessionPage(props: GymSessionPageProps) {
  const { day, onBack } = props;
  const gym = gymLogOf(day);
  const screen = gym == null ? "none" : gym.startedAt == null ? "overview" : gym.finishedAt != null || gym.queue.length === 0 ? "summary" : "step";
  useEffect(() => { window.scrollTo(0, 0); }, [screen]);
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
  if (screen === "overview") return <Overview {...props} gym={gym} />;
  if (screen === "summary") return <Summary {...props} gym={gym} />;
  return <Step {...props} gym={gym} />;
}

type WithGym = GymSessionPageProps & { gym: GymSessionLog };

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

function Overview({ day, gym, onUpdate, onDiscard, onBack }: WithGym) {
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-10 pt-6">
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
      <Button size="lg" className="w-full" onClick={() => onUpdate(startSession(day, new Date().toISOString()))}>
        Empezar
      </Button>
      <Button variant="ghost" className="w-full text-muted-foreground" onClick={() => onDiscard(day.id)}>
        Descartar
      </Button>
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

function Step({ day, gym, freeTrainingDays, exercises, onUpdate, onAddExercises, onBack }: WithGym) {
  const slotId = gym.queue[0];
  const planSlot = slotById(gym.letter, slotId);
  const log = gym.slots[slotId];
  const timer = useRestTimer();
  const [repsDraft, setRepsDraft] = useState<Record<number, number>>({});
  useEffect(() => { setRepsDraft({}); }, [slotId, log?.choice]);
  useEffect(() => { window.scrollTo(0, 0); }, [slotId]);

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

  function switchTo(choice: "primary" | "alternative") {
    const result = chooseMovement(day, slotId, choice, freeTrainingDays, exercises, now());
    if (result.newExercises.length > 0) onAddExercises(result.newExercises);
    onUpdate(result.day);
  }

  function markSet(index: number) {
    const reps = repsDraft[index] ?? log.target.reps[index] ?? log.target.reps[log.target.reps.length - 1];
    onUpdate(logSet(day, slotId, { weight: log.weight ?? 0, reps }));
    timer.start(movement.restSeconds);
  }

  function nextSlot() {
    timer.stop();
    onUpdate(completeSlot(day, slotId, now()));
  }

  const rest = timer.remaining;

  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-10 pt-6">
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
        <h2 className="text-2xl font-bold leading-tight">{movement.label}</h2>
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
          <label className="flex items-baseline gap-1">
            <input
              inputMode="decimal"
              aria-label="Peso"
              className="w-20 bg-transparent text-center text-2xl font-bold outline-none"
              value={log.weight == null ? "" : formatWeight(log.weight)}
              placeholder="?"
              onChange={(event) => {
                const parsed = Number(event.target.value.replace(",", "."));
                onUpdate(setWorkingWeight(day, slotId, event.target.value === "" || Number.isNaN(parsed) ? null : parsed));
              }}
            />
            <span className="text-sm text-muted-foreground">kg{movement.weightNote ? ` ${movement.weightNote}` : ""}</span>
          </label>
          <Button variant="ghost" size="icon" aria-label="Más peso"
            onClick={() => onUpdate(setWorkingWeight(day, slotId, (log.weight ?? 0) + step))}>
            <Plus className="h-5 w-5" />
          </Button>
        </div>

        <ul className="space-y-2">
          {Array.from({ length: setCount }, (_, index) => {
            const logged = done[index];
            const goal = log.target.reps[index];
            if (logged != null) {
              return (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => onUpdate(removeSet(day, slotId, index))}
                    className="flex w-full items-center justify-between rounded-lg bg-green-600/15 px-3 py-3 text-left"
                    aria-label={`Deshacer serie ${index + 1}`}
                  >
                    <span>Serie {index + 1}</span>
                    <span className="flex items-center gap-2 font-semibold">
                      {logged.weight > 0 ? `${formatWeight(logged.weight)} × ` : ""}{logged.reps}
                      <Check className="h-5 w-5 text-green-600" />
                    </span>
                  </button>
                </li>
              );
            }
            const reps = repsDraft[index] ?? goal;
            const isNext = index === done.length;
            return (
              <li key={index} className={cn("flex items-center gap-2 rounded-lg border px-2 py-1", !isNext && "opacity-50")}>
                <span className="w-16 text-sm">Serie {index + 1}</span>
                <Button variant="ghost" size="icon" aria-label="Una rep menos" disabled={!isNext}
                  onClick={() => setRepsDraft({ ...repsDraft, [index]: Math.max(0, reps - 1) })}>
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="w-8 text-center text-xl font-bold">{reps}</span>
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

        <Button size="lg" className="w-full" variant={allDone ? "default" : "outline"} onClick={nextSlot}>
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
          onClick={() => { timer.stop(); onUpdate(doLater(day, slotId, now())); }}>
          <ArrowDown className="h-4 w-4" />
          <span className="text-xs">Más tarde</span>
        </Button>
        <Button variant="outline" className="h-auto flex-col py-2"
          onClick={() => { timer.stop(); onUpdate(skipSlot(day, slotId, now())); }}>
          <SkipForward className="h-4 w-4" />
          <span className="text-xs">Saltear</span>
        </Button>
      </div>

      {log.choice === "alternative" && planSlot.alternative != null && (
        <p className="text-xs text-muted-foreground">Original: {planSlot.primary.label} ({planSlot.primary.floor}).</p>
      )}

      <Queue gym={gym} current={slotId} onPick={(id) => { timer.stop(); onUpdate(doNow(day, id, now())); }} />

      <Button variant="ghost" className="w-full text-muted-foreground"
        onClick={() => { timer.stop(); onUpdate(finishSession(day, now())); }}>
        Terminar el entrenamiento acá
      </Button>
    </div>
  );
}

function Queue({ gym, current, onPick }: { gym: GymSessionLog; current: string; onPick: (slotId: string) => void }) {
  const rest = gym.queue.filter((id) => id !== current);
  const skipped = Object.values(gym.slots).filter((slot) => slot.status === "skipped");
  if (rest.length === 0 && skipped.length === 0) return null;
  const row = (slotId: string, note?: string) => {
    const slot = slotById(gym.letter, slotId);
    const log = gym.slots[slotId];
    if (slot == null || log == null) return null;
    const movement = movementFor(slot, log.choice);
    return (
      <li key={slotId}>
        <button type="button" onClick={() => onPick(slotId)}
          className="flex w-full items-center justify-between px-3 py-2 text-left">
          <span className="text-sm">
            {movement.label} <FloorTag floor={movement.floor} />
            {note != null && <span className="ml-1 text-xs text-muted-foreground">{note}</span>}
          </span>
          <span className="text-xs font-medium text-primary">Hacer ahora</span>
        </button>
      </li>
    );
  };
  return (
    <div>
      <p className="mb-1 text-sm font-medium text-muted-foreground">Después</p>
      <ul className="divide-y rounded-xl border">
        {rest.map((id) => row(id))}
        {skipped.map((slot) => row(slot.slotId, "(salteado)"))}
      </ul>
    </div>
  );
}

function Summary({ day, gym, onUpdate, onBack }: WithGym) {
  const slots: GymSlot[] = GYM_PLANS[gym.letter].slots;
  return (
    <div className="mx-auto max-w-lg space-y-4 px-4 pb-10 pt-6">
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
                onClick={() => {
                  const at = new Date().toISOString();
                  onUpdate(doNow(gym.finishedAt != null ? reopenSession(day, at) : day, slot.id, at));
                }}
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
                <div className="text-xs text-muted-foreground">
                  {sets.map((set) => (set.weight > 0 ? `${formatWeight(set.weight)}×${set.reps}` : `${set.reps}`)).join(", ")}
                </div>
              )}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">Tocá un ejercicio para volver a hacerlo o corregirlo.</p>
      {gym.finishedAt == null ? (
        <Button size="lg" className="w-full" onClick={() => onUpdate(finishSession(day, new Date().toISOString()))}>
          Terminar
        </Button>
      ) : (
        <Button size="lg" className="w-full" onClick={onBack}>
          Listo
        </Button>
      )}
      {gym.finishedAt != null && (
        <Button variant="ghost" className="w-full text-muted-foreground"
          onClick={() => onUpdate(reopenSession(day, new Date().toISOString()))}>
          Reabrir para seguir anotando
        </Button>
      )}
    </div>
  );
}
