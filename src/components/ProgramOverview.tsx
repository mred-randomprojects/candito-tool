import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import type {
  ExerciseDefinition,
  ExerciseMaxEntry,
  MainLift,
  MainLiftExerciseMap,
  Program,
  CycleData,
  WorkoutDay,
  WorkoutLog,
  Sex,
  TrainingMaxSnapshot,
} from "../types";
import { programTypeFromInputs } from "../types";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "./ui/card";
import { Badge } from "./ui/badge";
import { Input } from "./ui/input";
import { ArrowLeft, CalendarDays, Check, Clipboard, Pencil, Plus, RefreshCw } from "lucide-react";
import { StrengthCategory } from "./StrengthCategory";
import { buildCycleClipboardText } from "../cycleClipboard";
import { parseFlexibleFloat } from "../numberInput";
import { baseDateForDay, buildSchedule, findTodayTarget, logKeyFor } from "../schedule";
import { localDateString } from "../trainingDate";
import { cn } from "@/lib/utils";
import {
  exercisesForSelect,
  latestMaxForExercise,
  mainLiftExerciseIdsFromInputs,
} from "../exerciseCatalog";
import {
  mainLiftNamesFromInputs,
} from "../exerciseNames";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import {
  snapshotFromInputs,
  snapshotsEqual,
} from "../trainingMaxSnapshot";

interface ProgramOverviewProps {
  program: Program;
  cycleData: CycleData;
  exercises: Record<string, ExerciseDefinition>;
  exerciseMaxes: ExerciseMaxEntry[];
  bodyWeight?: number;
  sex?: Sex;
  onSelectWorkout: (weekIndex: number, dayIndex: number) => void;
  onMarkWeekComplete: (weekIndex: number) => void;
  onNewCycle: () => void;
  onBack: () => void;
  isReadOnly: boolean;
  onRecalculateRemaining?: () => void;
  /** Linear program only: change the number of scheduled weeks. */
  onSetLinearWeekCount?: (weekCount: number) => void;
  onUpdateTrainingInputs?: (
    bench: number,
    squat: number,
    deadlift: number,
    mainLiftExerciseIds: Required<MainLiftExerciseMap>,
    mainLiftNames: Record<MainLift, string>,
  ) => void;
}

function formatDayDate(date: string): string {
  return new Date(date + "T00:00:00").toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

const TARGET_LABELS = {
  today: "Today",
  next: "Next",
  last: "End",
} as const;

function getWorkoutLog(
  cycleData: CycleData,
  weekIndex: number,
  dayIndex: number,
): WorkoutLog | undefined {
  return cycleData.workoutLogs[`w${weekIndex}-d${dayIndex}`];
}

function isWeekComplete(
  cycleData: CycleData,
  weekIndex: number,
  dayCount: number,
): boolean {
  if (dayCount === 0) return false;
  for (let i = 0; i < dayCount; i++) {
    const log = getWorkoutLog(cycleData, weekIndex, i);
    if (log == null || !log.completed) return false;
  }
  return true;
}

function getWorkoutSummary(
  exercises: { name: string; isMainLift: boolean; mainLift?: MainLift }[],
): string {
  const mainLifts = exercises
    .map((e) => {
      if (e.mainLift === "bench") {
        return e.name === "Bench Press" ? "Bench" : e.name;
      }
      if (e.mainLift != null) return e.name;
      if (!e.isMainLift) return "";
      if (e.name === "Bench Press") return "Bench";
      if (e.name === "Extra Volume Squats") return "";
      if (e.name === "Back Off Squats") return "";
      return e.name;
    })
    .filter((n) => n.length > 0);
  if (mainLifts.length === 0) {
    // By-feel variation days have no main lifts — show the leading exercises.
    return exercises
      .filter((e) => !e.name.startsWith("Optional"))
      .slice(0, 2)
      .map((e) => e.name)
      .join(" + ");
  }
  return [...new Set(mainLifts)].join(" + ");
}

function dayLabel(day: Pick<WorkoutDay, "label" | "type">): string {
  return day.label ?? (day.type === "lower" ? "Lower" : "Upper");
}

function weekHasLoggedData(
  cycleData: CycleData,
  weekIndex: number,
  dayCount: number,
): boolean {
  for (let dayIndex = 0; dayIndex < dayCount; dayIndex++) {
    const log = getWorkoutLog(cycleData, weekIndex, dayIndex);
    if (log == null) continue;
    if (log.completed || log.startedAt != null || log.notes.trim().length > 0) {
      return true;
    }
    const hasSetData = log.exerciseLogs.some((exerciseLog) =>
      [...exerciseLog.setLogs, ...(exerciseLog.warmUpSetLogs ?? [])].some(
        (setLog) =>
          setLog.actualReps != null ||
          setLog.actualWeight != null ||
          setLog.difficulty != null ||
          setLog.notes.length > 0,
      ),
    );
    if (hasSetData) return true;
  }
  return false;
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText != null) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();

  try {
    if (!document.execCommand("copy")) {
      throw new Error("Copy command failed");
    }
  } finally {
    document.body.removeChild(textarea);
  }
}

export const ProgramOverview = memo(function ProgramOverview({
  program,
  cycleData,
  exercises,
  exerciseMaxes,
  bodyWeight,
  sex,
  onSelectWorkout,
  onMarkWeekComplete,
  onNewCycle,
  onBack,
  isReadOnly,
  onRecalculateRemaining,
  onSetLinearWeekCount,
  onUpdateTrainingInputs,
}: ProgramOverviewProps) {
  const { inputs } = program;
  const isSixWeek = programTypeFromInputs(inputs) === "six-week";
  const mainLiftNames = mainLiftNamesFromInputs(inputs);
  const mainLiftExerciseIds = mainLiftExerciseIdsFromInputs(inputs);
  const currentSnapshot = snapshotFromInputs(inputs);
  const exerciseOptions = exercisesForSelect(exercises);
  const [editing1RMs, setEditing1RMs] = useState(false);
  const [confirming1RMs, setConfirming1RMs] = useState(false);
  const [editBench, setEditBench] = useState("");
  const [editSquat, setEditSquat] = useState("");
  const [editDeadlift, setEditDeadlift] = useState("");
  const [editBenchExerciseId, setEditBenchExerciseId] = useState("");
  const [editSquatExerciseId, setEditSquatExerciseId] = useState("");
  const [editDeadliftExerciseId, setEditDeadliftExerciseId] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">("idle");
  const [recalcStatus, setRecalcStatus] = useState<"idle" | "latest" | "current">("idle");

  // Jumping to the session being trained: a long cycle is a lot of scrolling
  // to reach the current week, so the overview goes there on its own and the
  // header keeps a button to come back to it.
  const todayString = localDateString();
  const todayTarget = useMemo(
    () => findTodayTarget(buildSchedule(program, cycleData), todayString),
    [program, cycleData, todayString],
  );
  const dayRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const flashTimeoutRef = useRef<number | null>(null);
  const autoScrolled = useRef(false);

  const scrollToTarget = useCallback(
    (behavior: ScrollBehavior) => {
      if (todayTarget == null) return;
      const element = dayRefs.current.get(todayTarget.key);
      if (element == null) return;
      element.scrollIntoView({ behavior, block: "center" });
      setFlashKey(todayTarget.key);
      if (flashTimeoutRef.current != null) {
        window.clearTimeout(flashTimeoutRef.current);
      }
      flashTimeoutRef.current = window.setTimeout(() => setFlashKey(null), 1800);
    },
    [todayTarget],
  );

  useEffect(
    () => () => {
      if (flashTimeoutRef.current != null) {
        window.clearTimeout(flashTimeoutRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (autoScrolled.current || todayTarget == null) return;
    // One frame so the weeks have laid out and the jump lands where it should.
    const frame = requestAnimationFrame(() => {
      autoScrolled.current = true;
      scrollToTarget("auto");
    });
    return () => cancelAnimationFrame(frame);
  }, [todayTarget, scrollToTarget]);
  const latestBenchMax = latestMaxForExercise(
    exerciseMaxes,
    mainLiftExerciseIds.bench,
    inputs.weightUnit,
  );
  const latestSquatMax = latestMaxForExercise(
    exerciseMaxes,
    mainLiftExerciseIds.squat,
    inputs.weightUnit,
  );
  const latestDeadliftMax = latestMaxForExercise(
    exerciseMaxes,
    mainLiftExerciseIds.deadlift,
    inputs.weightUnit,
  );
  const latestSnapshot: TrainingMaxSnapshot | null =
    latestBenchMax != null && latestSquatMax != null && latestDeadliftMax != null
      ? {
          ...currentSnapshot,
          bench1RM: latestBenchMax.value,
          squat1RM: latestSquatMax.value,
          deadlift1RM: latestDeadliftMax.value,
        }
      : null;
  const latestDiffers =
    latestSnapshot != null && !snapshotsEqual(currentSnapshot, latestSnapshot);
  const editable = onUpdateTrainingInputs != null && !isReadOnly;

  function startEditing1RMs() {
    setEditBench(String(inputs.bench1RM));
    setEditSquat(String(inputs.squat1RM));
    setEditDeadlift(String(inputs.deadlift1RM));
    setEditBenchExerciseId(mainLiftExerciseIds.bench);
    setEditSquatExerciseId(mainLiftExerciseIds.squat);
    setEditDeadliftExerciseId(mainLiftExerciseIds.deadlift);
    setEditing1RMs(true);
    setConfirming1RMs(false);
  }

  function requestConfirmation() {
    const bench = parseFlexibleFloat(editBench);
    const squat = parseFlexibleFloat(editSquat);
    const deadlift = parseFlexibleFloat(editDeadlift);
    if (isNaN(bench) || isNaN(squat) || isNaN(deadlift)) return;
    if (bench <= 0 || squat <= 0 || deadlift <= 0) return;
    const idsUnchanged =
      editBenchExerciseId === mainLiftExerciseIds.bench &&
      editSquatExerciseId === mainLiftExerciseIds.squat &&
      editDeadliftExerciseId === mainLiftExerciseIds.deadlift;
    if (
      bench === inputs.bench1RM &&
      squat === inputs.squat1RM &&
      deadlift === inputs.deadlift1RM &&
      idsUnchanged
    ) {
      setEditing1RMs(false);
      return;
    }
    setConfirming1RMs(true);
  }

  function confirmUpdate() {
    const bench = parseFlexibleFloat(editBench);
    const squat = parseFlexibleFloat(editSquat);
    const deadlift = parseFlexibleFloat(editDeadlift);
    const ids = {
      bench: editBenchExerciseId,
      squat: editSquatExerciseId,
      deadlift: editDeadliftExerciseId,
    };
    if (
      exercises[ids.bench] == null ||
      exercises[ids.squat] == null ||
      exercises[ids.deadlift] == null
    ) {
      return;
    }
    const updatedNames = {
      bench: exercises[ids.bench].name,
      squat: exercises[ids.squat].name,
      deadlift: exercises[ids.deadlift].name,
    };
    onUpdateTrainingInputs?.(bench, squat, deadlift, ids, updatedNames);
    setEditing1RMs(false);
    setConfirming1RMs(false);
  }

  function recalculateRemaining() {
    if (latestDiffers && latestSnapshot != null) {
      onUpdateTrainingInputs?.(
        latestSnapshot.bench1RM,
        latestSnapshot.squat1RM,
        latestSnapshot.deadlift1RM,
        mainLiftExerciseIds,
        mainLiftNames,
      );
      setRecalcStatus("latest");
      window.setTimeout(() => setRecalcStatus("idle"), 2500);
      return;
    }
    onRecalculateRemaining?.();
    setRecalcStatus("current");
    window.setTimeout(() => setRecalcStatus("idle"), 2500);
  }

  function cancelEditing() {
    setEditing1RMs(false);
    setConfirming1RMs(false);
  }

  async function copyCycleToClipboard() {
    const text = buildCycleClipboardText(program, cycleData);
    try {
      await copyTextToClipboard(text);
      setCopyStatus("copied");
      window.setTimeout(() => setCopyStatus("idle"), 2000);
    } catch {
      setCopyStatus("error");
      window.setTimeout(() => setCopyStatus("idle"), 3000);
    }
  }

  function updateEditExercise(lift: MainLift, exerciseId: string): void {
    const latest = latestMaxForExercise(
      exerciseMaxes,
      exerciseId,
      inputs.weightUnit,
    );
    if (lift === "bench") {
      setEditBenchExerciseId(exerciseId);
      setEditBench(latest != null ? String(latest.value) : "");
    } else if (lift === "squat") {
      setEditSquatExerciseId(exerciseId);
      setEditSquat(latest != null ? String(latest.value) : "");
    } else {
      setEditDeadliftExerciseId(exerciseId);
      setEditDeadlift(latest != null ? String(latest.value) : "");
    }
  }

  // Find the first incomplete workout across all weeks
  let nextWorkout: { weekIndex: number; dayIndex: number } | null = null;
  for (let wi = 0; wi < program.weeks.length && nextWorkout == null; wi++) {
    const wk = program.weeks[wi];
    if (wk.workoutDays.length === 0) continue;
    for (let di = 0; di < wk.workoutDays.length; di++) {
      const log = getWorkoutLog(cycleData, wi, di);
      if (log == null || !log.completed) {
        nextWorkout = { weekIndex: wi, dayIndex: di };
        break;
      }
    }
  }

  const liftRows = [
    {
      key: "bench",
      label: "Bench",
      name: mainLiftNames.bench,
      value: inputs.bench1RM,
      editExerciseId: editBenchExerciseId,
      editValue: editBench,
      setEditValue: setEditBench,
    },
    {
      key: "squat",
      label: "Squat",
      name: mainLiftNames.squat,
      value: inputs.squat1RM,
      editExerciseId: editSquatExerciseId,
      editValue: editSquat,
      setEditValue: setEditSquat,
    },
    {
      key: "deadlift",
      label: "Deadlift",
      name: mainLiftNames.deadlift,
      value: inputs.deadlift1RM,
      editExerciseId: editDeadliftExerciseId,
      editValue: editDeadlift,
      setEditValue: setEditDeadlift,
    },
  ] satisfies {
    key: MainLift;
    label: string;
    name: string;
    value: number;
    editExerciseId: string;
    editValue: string;
    setEditValue: (value: string) => void;
  }[];

  return (
    <div className="min-h-dvh pb-24">
      {/* Header */}
      <div className="sticky top-[env(safe-area-inset-top)] z-10 bg-background/90 backdrop-blur-sm border-b px-4 py-4">
        <div className="max-w-lg mx-auto flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={onBack}
              aria-label="Back"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold">
                {cycleData.name}
                {isReadOnly && (
                  <span className="text-xs font-normal text-muted-foreground ml-2">
                    (archived)
                  </span>
                )}
              </h1>
              <p className="truncate text-xs text-muted-foreground">
                Started{" "}
                {new Date(inputs.startDate + "T00:00:00").toLocaleDateString(
                  "en-US",
                  { month: "long", day: "numeric", year: "numeric" },
                )}
              </p>
            </div>
          </div>
          {/* The header lives in a phone-width column, so the secondary
              actions are icon-only: the jump-to-today button is the one that
              matters mid-session and it keeps its label. */}
          <div className="flex shrink-0 items-center gap-1.5">
            {todayTarget != null && (
              <Button
                size="sm"
                onClick={() => scrollToTarget("smooth")}
                className="gap-1.5"
                title={`Jump to ${TARGET_LABELS[todayTarget.kind].toLowerCase()}'s workout`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                <span>{TARGET_LABELS[todayTarget.kind]}</span>
              </Button>
            )}
            {editable && (
              <Button
                variant="outline"
                size="sm"
                onClick={recalculateRemaining}
                className="w-9 px-0"
                aria-label="Recalculate remaining workouts"
                title={
                  latestDiffers
                    ? "Recalculate remaining workouts from latest saved 1RMs"
                    : "Recalculate remaining workouts from the current 1RMs"
                }
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={copyCycleToClipboard}
              className="w-9 px-0"
              aria-label="Copy cycle details"
              title="Copy cycle details"
            >
              {copyStatus === "copied" ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Clipboard className="h-3.5 w-3.5" />
              )}
            </Button>
            {!isReadOnly && (
              <Button
                variant="outline"
                size="sm"
                onClick={onNewCycle}
                className="w-9 px-0"
                aria-label="Start a new cycle"
                title="Start a new cycle"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
        {copyStatus === "error" && (
          <div className="max-w-lg mx-auto mt-2 text-right text-[10px] text-destructive">
            Could not copy. Check browser clipboard permissions.
          </div>
        )}
        {recalcStatus !== "idle" && (
          <div className="max-w-lg mx-auto mt-2 text-right text-[10px] text-muted-foreground">
            {recalcStatus === "latest"
              ? "Remaining workouts recalculated from latest saved 1RMs."
              : "Remaining workouts recalculated from current 1RMs."}
          </div>
        )}
      </div>

      {/* Stats bar */}
      <div className="max-w-lg mx-auto px-4 mt-4">
        {!editing1RMs ? (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-3">
              {liftRows.map(({ key, name, value }) => (
                <Card key={key} className="text-center">
                  <CardContent className="p-3">
                    <div
                      className="mb-0.5 truncate text-[11px] text-muted-foreground"
                      title={`${name} 1RM`}
                    >
                      {name} 1RM
                    </div>
                    <div className="text-lg font-bold">
                      {value}
                      <span className="ml-0.5 text-xs text-muted-foreground">
                        {inputs.weightUnit}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
            {editable && (
              <div className="flex justify-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={startEditing1RMs}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit 1RMs
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={recalculateRemaining}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Recalc Remaining
                </Button>
              </div>
            )}
          </div>
        ) : (
          <Card>
            <CardContent className="p-4 space-y-3">
              {!confirming1RMs ? (
                <>
                  <div className="text-xs text-muted-foreground font-medium">
                    Update main exercises ({inputs.weightUnit})
                  </div>
                  <div className="space-y-2">
                    {liftRows.map(({ key, label, editExerciseId, editValue, setEditValue }) => (
                      <div key={key}>
                        <label className="block text-[10px] text-muted-foreground mb-1">
                          {label}
                        </label>
                        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
                          <Select
                            value={editExerciseId}
                            onValueChange={(exerciseId) =>
                              updateEditExercise(key, exerciseId)
                            }
                          >
                            <SelectTrigger className="h-10">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {exerciseOptions.map((exercise) => (
                                <SelectItem key={exercise.id} value={exercise.id}>
                                  {exercise.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Input
                            type="text"
                            inputMode="decimal"
                            pattern="[0-9]*[.,]?[0-9]*"
                            value={editValue}
                            onChange={(e) => setEditValue(e.target.value)}
                            className="text-center text-sm font-bold h-10"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" className="flex-1" onClick={requestConfirmation}>
                      Update
                    </Button>
                    <Button size="sm" variant="ghost" onClick={cancelEditing}>
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="text-sm font-medium text-center">
                    Update program settings?
                  </div>
                  <div className="text-xs text-muted-foreground text-center">
                    This recalculates unfinished days from the selected exercises and 1RMs.
                    Completed workouts keep their logged prescriptions.
                  </div>
                  <div className="grid grid-cols-3 gap-3 text-center text-xs">
                    {liftRows.map(({ key, name, editExerciseId, value, editValue }) => (
                      <div key={key}>
                        <div className="text-muted-foreground truncate">
                          {exercises[editExerciseId]?.name ?? name}
                        </div>
                        <div>
                          <span className="text-muted-foreground/60">{value}</span>
                          {" → "}
                          <span className="font-bold">{editValue}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" className="flex-1" onClick={confirmUpdate}>
                      Confirm
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirming1RMs(false)}>
                      Back
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Strength Level */}
      {bodyWeight != null && sex != null && (
        <div className="max-w-lg mx-auto px-4 mt-4">
          <StrengthCategory
            bench1RM={inputs.bench1RM}
            squat1RM={inputs.squat1RM}
            deadlift1RM={inputs.deadlift1RM}
            bodyWeight={bodyWeight}
            sex={sex}
            weightUnit={inputs.weightUnit}
            mainLiftNames={mainLiftNames}
          />
        </div>
      )}

      {/* Weeks */}
      <div className="max-w-lg mx-auto px-4 mt-6 space-y-4">
        {program.weeks.map((week, weekIndex) => {
          const weekComplete = isWeekComplete(
            cycleData,
            weekIndex,
            week.workoutDays.length,
          );
          const isWeek6 = isSixWeek && week.weekNumber === 6;

          return (
            <Card
              key={week.weekNumber}
              className={
                weekComplete
                  ? "border-emerald-800/50 bg-emerald-950/20"
                  : undefined
              }
            >
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CardTitle>{week.title}</CardTitle>
                    {weekComplete && <Badge variant="success">Done</Badge>}
                  </div>
                  {!isReadOnly && !isWeek6 && !weekComplete && week.workoutDays.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-xs text-muted-foreground h-7"
                      onClick={() => onMarkWeekComplete(weekIndex)}
                    >
                      Mark all done
                    </Button>
                  )}
                </div>
                <CardDescription>{week.subtitle}</CardDescription>
              </CardHeader>

              {/* Workout days grid */}
              {!isWeek6 && (
                <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {week.workoutDays.map((day, dayIndex) => {
                    const log = getWorkoutLog(cycleData, weekIndex, dayIndex);
                    const done = log?.completed === true;
                    const started = log?.startedAt != null;
                    const logKey = logKeyFor(weekIndex, dayIndex);
                    const dateOvr = cycleData.dateOverrides?.[logKey];
                    // yyyy-MM-dd sorts chronologically, so plain string
                    // comparison is enough to place a day against today.
                    const workoutDate =
                      dateOvr?.date ??
                      baseDateForDay(inputs.startDate, day.dayOffset);
                    const isToday = workoutDate === todayString;
                    const isPast = workoutDate < todayString && !done;
                    const isNext =
                      nextWorkout != null &&
                      nextWorkout.weekIndex === weekIndex &&
                      nextWorkout.dayIndex === dayIndex;

                    return (
                      <button
                        key={dayIndex}
                        ref={(element) => {
                          dayRefs.current.set(logKey, element);
                        }}
                        onClick={() => onSelectWorkout(weekIndex, dayIndex)}
                        className={cn(
                          "rounded-xl p-3 text-left transition-all border",
                          done
                            ? "bg-emerald-950/30 border-emerald-800/40"
                            : started
                              ? "bg-amber-950/20 border-amber-800/40"
                              : isNext
                                ? "bg-primary/10 border-primary/50 ring-1 ring-primary/30"
                                : isPast
                                  ? "bg-secondary/30 border-border/50 opacity-60 hover:opacity-100 hover:border-foreground/20 hover:bg-secondary"
                                  : "bg-secondary/50 border-border hover:border-foreground/20 hover:bg-secondary",
                          flashKey === logKey &&
                            "ring-2 ring-primary ring-offset-2 ring-offset-background",
                        )}
                      >
                        <div
                          className={cn(
                            "text-[10px] mb-1 flex items-center gap-1",
                            dateOvr != null
                              ? "text-amber-400"
                              : "text-muted-foreground",
                          )}
                        >
                          <span className="truncate">
                            {formatDayDate(workoutDate)}
                          </span>
                          {dateOvr != null && (
                            <span className="text-amber-400/60">↻</span>
                          )}
                          {isToday && (
                            <span className="ml-auto shrink-0 rounded bg-primary/20 px-1 font-semibold text-primary">
                              Today
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-semibold mb-0.5">
                          {dayLabel(day)}
                        </div>
                        <div className="text-[10px] text-muted-foreground truncate">
                          {getWorkoutSummary(day.exercises)}
                        </div>
                        {done && (
                          <div className="text-[10px] text-emerald-500 mt-1">
                            Completed
                          </div>
                        )}
                        {started && !done && (
                          <div className="text-[10px] text-amber-500 mt-1">
                            In progress
                          </div>
                        )}
                        {isNext && !started && (
                          <div className="text-[10px] text-primary mt-1">
                            Up next
                          </div>
                        )}
                        {isPast && !started && !isNext && (
                          <div className="text-[10px] text-muted-foreground/60 mt-1">
                            Past
                          </div>
                        )}
                      </button>
                    );
                  })}
                </CardContent>
              )}

              {/* Week 6 special content */}
              {isWeek6 && (
                <CardContent className="space-y-2">
                  <p className="text-xs text-muted-foreground">
                    Choose one of these options:
                  </p>
                  <div className="space-y-1.5 text-xs">
                    {[
                      "Skip Week 6. Use projected 1RM from Week 5. Start next cycle.",
                      "Use projected max for next cycle, but take a deload week.",
                      "Test your actual 1RM, then deload or start new cycle.",
                    ].map((text, i) => (
                      <div
                        key={i}
                        className="bg-secondary/50 rounded-lg p-2.5 border"
                      >
                        <span className="text-primary font-semibold">
                          {i + 1}.
                        </span>{" "}
                        {text}
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-2">
                    Projected max: multiply Week 5 weight by 1.03 (2 reps),
                    1.06 (3 reps), or 1.09 (4 reps).
                  </p>
                </CardContent>
              )}
            </Card>
          );
        })}

        {/* Linear program: extend or trim the schedule */}
        {onSetLinearWeekCount != null && (() => {
          const weekCount = program.weeks.length;
          const lastWeekIndex = weekCount - 1;
          const canRemoveLastWeek =
            weekCount > 1 &&
            !weekHasLoggedData(
              cycleData,
              lastWeekIndex,
              program.weeks[lastWeekIndex].workoutDays.length,
            );
          return (
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1 gap-1.5"
                onClick={() => onSetLinearWeekCount(weekCount + 1)}
              >
                <Plus className="h-4 w-4" />
                Add Week {weekCount + 1}
              </Button>
              {canRemoveLastWeek && (
                <Button
                  variant="ghost"
                  className="text-muted-foreground"
                  onClick={() => onSetLinearWeekCount(weekCount - 1)}
                >
                  Remove Week {weekCount}
                </Button>
              )}
            </div>
          );
        })()}
      </div>
    </div>
  );
});
