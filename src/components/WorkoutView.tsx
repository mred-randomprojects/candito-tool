import { useState, useCallback, useEffect, useRef, memo } from "react";
import { format, parse } from "date-fns";
import type {
  ProgramWeek,
  WorkoutDay,
  WorkoutLog,
  SetLog,
  WeightUnit,
  DateOverride,
  Difficulty,
  MainLift,
  TrainingMaxSnapshot,
} from "../types";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Badge } from "./ui/badge";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Calendar } from "./ui/calendar";
import { ArrowLeft, Eye, EyeOff, Check, X, CalendarDays, RotateCcw } from "lucide-react";
import { estimate1RM, estimateFromPrescription, format1RM } from "../oneRepMax";
import { classifyStrength, liftFromExerciseName, LEVEL_COLORS } from "../strengthStandards";
import type { Sex } from "../types";
import { getWarmUpSetsForExercise } from "../warmUp";
import { progressionWarningForExercise } from "../progressionInsights";
import { emptySetLog, formatLoggedSets } from "../setLogs";
import { daysBetween } from "../schedule";
import {
  parseFlexibleFloat,
  parseNullableFloat,
  parseNullableInt,
} from "../numberInput";
import { cn } from "@/lib/utils";
import {
  formatTrainingMaxValue,
  verifyWorkoutLogPrescription,
} from "../trainingMaxSnapshot";

export interface PreviousSession {
  weekNumber: number;
  log: WorkoutLog;
}

/**
 * Linear program (weeks 2+): the chooser for how much each main lift rises
 * vs the previous week — the guide's "each week add 0–10 lb" rule, with the
 * negative choice being its reset drop after missed reps.
 */
export interface LinearProgressionControls {
  unit: WeightUnit;
  /** Effective change vs the previous week, per main lift. */
  increments: Partial<Record<MainLift, number>>;
  choices: number[];
  defaultIncrement: number;
  /** Absent when the day is completed or the cycle is read-only. */
  onSelectIncrement?: (lift: MainLift, increment: number) => void;
}

/**
 * Control-day aid: what the mirrored main lift looked like this week plus
 * the guide's pause-work starting weight (~70% of that lift's 1RM).
 */
export interface ControlLiftReference {
  /** Display name of the mirrored main lift, e.g. "Squat". */
  liftName: string;
  /** The guide's control-day starting weight: ~70% of the lift's 1RM. */
  guideStart: number;
  /** This week's heavy-day prescription for the lift. */
  heavyPrescribed: number | null;
  /** This week's logged heavy-day sets, e.g. "100×6, 100×6", if any. */
  heavySummary: string | null;
}

interface EditingSet {
  exerciseIndex: number;
  setIndex: number;
  isWarmUp: boolean;
}

interface WorkoutViewProps {
  week: ProgramWeek;
  day: WorkoutDay;
  weekIndex: number;
  dayIndex: number;
  startDate: string;
  weightUnit: WeightUnit;
  bodyWeight?: number;
  sex?: Sex;
  log: WorkoutLog | undefined;
  /** Matching earlier weeks' logs, most recent first (linear program). */
  previousSessions?: PreviousSession[];
  calculatedFrom: TrainingMaxSnapshot;
  dateOverride?: DateOverride;
  linearProgression?: LinearProgressionControls;
  /** Linear control days: per-lift heavy-day/guide reference numbers. */
  controlReferences?: Partial<Record<MainLift, ControlLiftReference>>;
  onStartWorkout?: () => void;
  onBack: () => void;
  onMarkComplete?: (log: WorkoutLog) => void;
  onUpdateLog?: (log: WorkoutLog) => void;
  onUpdateDateOverride?: (
    override: DateOverride | null,
    options?: { cascade: boolean },
  ) => void;
  /** How many later days a cascading reschedule would move. */
  laterUnfinishedDayCount?: number;
}

function emptyLog(day: WorkoutDay): WorkoutLog {
  return {
    completed: true,
    startedAt: null,
    completedAt: new Date().toISOString(),
    exerciseLogs: day.exercises.map((ex) => ({
      setLogs: ex.sets.map((set) => emptySetLog(set.weight)),
    })),
    notes: "",
  };
}

function emptyNotStartedLog(day: WorkoutDay, weightUnit: WeightUnit): WorkoutLog {
  return {
    completed: false,
    startedAt: null,
    completedAt: null,
    exerciseLogs: day.exercises.map((ex) => {
      const warmUps = getWarmUpSetsForExercise(ex, weightUnit);
      return {
        setLogs: ex.sets.map((set) => emptySetLog(set.weight)),
        ...(warmUps.length > 0
          ? {
              warmUpSetLogs: warmUps.map((set) => emptySetLog(set.weight)),
            }
          : {}),
      };
    }),
    notes: "",
  };
}

const DIFFICULTY_LABELS: Record<number, string> = {
  1: "Easy",
  2: "Moderate",
  3: "Hard",
  4: "Very Hard",
  5: "Maximum",
};

const DIFFICULTY_COLORS: Record<number, string> = {
  1: "text-emerald-400",
  2: "text-green-400",
  3: "text-yellow-400",
  4: "text-orange-400",
  5: "text-red-400",
};

const DIFFICULTY_OPTIONS: { value: Difficulty; label: string; activeClass: string }[] = [
  { value: 1, label: "Easy", activeClass: "bg-emerald-700 text-emerald-100 border-emerald-600" },
  { value: 2, label: "Med", activeClass: "bg-green-700 text-green-100 border-green-600" },
  { value: 3, label: "Hard", activeClass: "bg-yellow-700 text-yellow-100 border-yellow-600" },
  { value: 4, label: "V.Hard", activeClass: "bg-orange-700 text-orange-100 border-orange-600" },
  { value: 5, label: "Max", activeClass: "bg-red-700 text-red-100 border-red-600" },
];

interface SetEditFormProps {
  weightPlaceholder: string;
  editWeight: string;
  editReps: string;
  editDifficulty: Difficulty | null;
  editNotes: string;
  onChangeWeight: (value: string) => void;
  onChangeReps: (value: string) => void;
  onChangeDifficulty: (value: Difficulty | null) => void;
  onChangeNotes: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** Inline editor for one logged set — shared by warm-up and working sets. */
function SetEditForm({
  weightPlaceholder,
  editWeight,
  editReps,
  editDifficulty,
  editNotes,
  onChangeWeight,
  onChangeReps,
  onChangeDifficulty,
  onChangeNotes,
  onSave,
  onCancel,
}: SetEditFormProps) {
  return (
    <div className="ml-8 mt-2 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <Input
          type="text"
          inputMode="decimal"
          pattern="[0-9]*[.,]?[0-9]*"
          value={editWeight}
          onChange={(e) => onChangeWeight(e.target.value)}
          placeholder={weightPlaceholder}
          className="h-11 text-center font-semibold"
        />
        <Input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={editReps}
          onChange={(e) => onChangeReps(e.target.value)}
          placeholder="Reps"
          className="h-11 text-center font-semibold"
        />
      </div>
      <div className="flex gap-1">
        {DIFFICULTY_OPTIONS.map(({ value, label, activeClass }) => (
          <button
            key={value}
            type="button"
            onClick={() =>
              onChangeDifficulty(editDifficulty === value ? null : value)
            }
            className={`flex-1 rounded-md py-2 text-xs font-medium transition-all border ${
              editDifficulty === value
                ? activeClass
                : "bg-secondary text-muted-foreground border-border"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <Input
        value={editNotes}
        onChange={(e) => onChangeNotes(e.target.value)}
        placeholder="Notes..."
        className="h-10"
      />
      <div className="flex gap-2">
        <Button className="h-10 flex-1" onClick={onSave}>
          <Check className="h-4 w-4 mr-1" />
          Save
        </Button>
        <Button variant="ghost" className="h-10 px-4" onClick={onCancel}>
          <X className="h-4 w-4 mr-1" />
          Cancel
        </Button>
      </div>
    </div>
  );
}

function signedIncrement(value: number): string {
  return value < 0 ? String(value) : `+${value}`;
}

/**
 * Free-form notes for the whole session, editable at any point — before the
 * workout starts, mid-session, or after completion. Autosaves like the free
 * training editor so a quick "escalator 5 min, 300 steps" never needs a
 * save button.
 */
function SessionNotesCard({
  initialNotes,
  onSave,
}: {
  initialNotes: string;
  onSave: (notes: string) => void;
}) {
  const [draft, setDraft] = useState(initialNotes);
  const [dirty, setDirty] = useState(false);
  const draftRef = useRef(initialNotes);
  const dirtyRef = useRef(false);
  const timeoutRef = useRef<number | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const flush = useCallback(() => {
    if (timeoutRef.current != null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    onSaveRef.current(draftRef.current);
    setDirty(false);
  }, []);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") flush();
    }
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      flush();
    };
  }, [flush]);

  function handleChange(value: string) {
    setDraft(value);
    draftRef.current = value;
    dirtyRef.current = true;
    setDirty(true);
    if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(flush, 600);
  }

  return (
    <Card className="mt-4">
      <CardContent className="p-3 space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs font-medium text-muted-foreground">
            Session notes
          </p>
          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
            {dirty ? (
              <span className="h-2 w-2 rounded-full bg-amber-400" />
            ) : (
              <Check className="h-3 w-3 text-emerald-400" />
            )}
            {dirty ? "Editing" : "Saved"}
          </div>
        </div>
        <textarea
          value={draft}
          onChange={(e) => handleChange(e.target.value)}
          onBlur={flush}
          rows={3}
          className="flex w-full resize-none rounded-lg border border-input bg-background px-3 py-2 ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          placeholder="Anything else from today — cardio, aches, tweaks..."
        />
      </CardContent>
    </Card>
  );
}

/**
 * Chips for the week-over-week raise of one main lift. Selecting one
 * represcribes this and every later incomplete week for that lift. The
 * Custom chip takes any value — e.g. +10 kg while catching back up to old
 * weights from a low restart base.
 */
function LinearRaisePicker({
  lift,
  progression,
}: {
  lift: MainLift;
  progression: LinearProgressionControls;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const increment = progression.increments[lift];
  if (increment == null) return null;
  const { unit, onSelectIncrement } = progression;

  if (onSelectIncrement == null) {
    return (
      <p className="mt-0.5 text-[10px] text-muted-foreground">
        Raise vs last week: {signedIncrement(increment)} {unit}
      </p>
    );
  }

  // A value set outside the standard choices still shows as selected.
  const choices = progression.choices.includes(increment)
    ? progression.choices
    : [...progression.choices, increment].sort((a, b) => a - b);
  const resetChoice = choices[0] < 0 ? choices[0] : null;

  const customValue = parseFlexibleFloat(customDraft);
  const customValid = Number.isFinite(customValue);

  const closeCustom = () => {
    setCustomOpen(false);
    setCustomDraft("");
  };

  const confirmCustom = () => {
    if (!customValid) return;
    onSelectIncrement(lift, customValue);
    closeCustom();
  };

  return (
    <div className="mt-1 space-y-1">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">
        Raise vs last week ({unit})
      </p>
      <div className="flex flex-wrap gap-1">
        {choices.map((choice) => (
          <button
            key={choice}
            type="button"
            onClick={() => {
              setCustomOpen(false);
              onSelectIncrement(lift, choice);
            }}
            className={`min-w-11 flex-1 rounded-md border py-1 text-[11px] font-medium transition-all ${
              choice === increment && !customOpen
                ? "bg-primary/15 border-primary/50 text-primary font-semibold"
                : "bg-secondary text-muted-foreground border-border hover:border-foreground/20"
            }`}
          >
            {signedIncrement(choice)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => (customOpen ? closeCustom() : setCustomOpen(true))}
          className={`min-w-11 flex-1 rounded-md border py-1 text-[11px] font-medium transition-all ${
            customOpen
              ? "bg-primary/15 border-primary/50 text-primary font-semibold"
              : "bg-secondary text-muted-foreground border-border hover:border-foreground/20"
          }`}
        >
          Custom
        </button>
      </div>
      {customOpen && (
        <div className="flex gap-1">
          <Input
            type="text"
            inputMode="decimal"
            pattern="-?[0-9]*[.,]?[0-9]*"
            value={customDraft}
            onChange={(e) => setCustomDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") confirmCustom();
            }}
            placeholder={`e.g. 10 (${unit})`}
            autoFocus
            className="h-9 flex-1 text-center text-sm font-semibold"
          />
          <Button
            className="h-9 px-3"
            onClick={confirmCustom}
            disabled={!customValid}
          >
            <Check className="h-4 w-4" />
          </Button>
        </div>
      )}
      {resetChoice != null && (
        <p className="text-[10px] text-muted-foreground/70">
          {signedIncrement(resetChoice)} is Candito's reset after missed reps —
          drop, then build back up.
        </p>
      )}
    </div>
  );
}

export const WorkoutView = memo(function WorkoutView({
  week,
  day,
  weekIndex,
  dayIndex,
  startDate,
  weightUnit,
  bodyWeight,
  sex,
  log,
  previousSessions,
  calculatedFrom,
  dateOverride,
  linearProgression,
  controlReferences,
  onStartWorkout,
  onBack,
  onMarkComplete,
  onUpdateLog,
  onUpdateDateOverride,
  laterUnfinishedDayCount = 0,
}: WorkoutViewProps) {
  const done = log?.completed === true;
  const logHasStarted = log?.startedAt != null || done;
  const [show1RM, setShow1RM] = useState(false);
  const [editingSet, setEditingSet] = useState<EditingSet | null>(null);
  const [editWeight, setEditWeight] = useState("");
  const [editReps, setEditReps] = useState("");
  const [editDifficulty, setEditDifficulty] = useState<Difficulty | null>(null);
  const [editNotes, setEditNotes] = useState("");

  const [datePopoverOpen, setDatePopoverOpen] = useState(false);
  const [editDate, setEditDate] = useState<Date | undefined>();
  const [editReason, setEditReason] = useState("");
  // Moving one session normally means moving the rest of the plan with it, so
  // the cascade is the default; the toggle is there for a one-off fix.
  const [shiftLaterDays, setShiftLaterDays] = useState(true);
  const [confirmingReset, setConfirmingReset] = useState(false);

  // Undo-complete is two taps (hover doesn't exist on touch screens).
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const undoTimeoutRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (undoTimeoutRef.current != null) {
        window.clearTimeout(undoTimeoutRef.current);
      }
    },
    [],
  );

  function handleCompletedBadgeTap() {
    if (log == null || onUpdateLog == null) return;
    if (!confirmingUndo) {
      setConfirmingUndo(true);
      if (undoTimeoutRef.current != null) {
        window.clearTimeout(undoTimeoutRef.current);
      }
      undoTimeoutRef.current = window.setTimeout(
        () => setConfirmingUndo(false),
        3000,
      );
      return;
    }
    if (undoTimeoutRef.current != null) {
      window.clearTimeout(undoTimeoutRef.current);
      undoTimeoutRef.current = null;
    }
    setConfirmingUndo(false);
    onUpdateLog({ ...log, completed: false, completedAt: null });
  }

  const originalDate = (() => {
    const d = new Date(startDate + "T00:00:00");
    d.setDate(d.getDate() + day.dayOffset);
    return d;
  })();

  const displayDate = dateOverride != null
    ? new Date(dateOverride.date + "T00:00:00")
    : originalDate;
  const canOpenDatePopover = onUpdateDateOverride != null || dateOverride != null;
  const calculatedFromRows = ([
    ["bench", calculatedFrom.mainLiftNames?.bench ?? "Bench", calculatedFrom.bench1RM],
    ["squat", calculatedFrom.mainLiftNames?.squat ?? "Squat", calculatedFrom.squat1RM],
    ["deadlift", calculatedFrom.mainLiftNames?.deadlift ?? "Deadlift", calculatedFrom.deadlift1RM],
  ] satisfies [MainLift, string, number][]);
  const calculationBadge =
    log == null
      ? {
          label: "Live",
          variant: "outline" as const,
          title: "No stored workout log yet; this view is generated from current cycle inputs.",
        }
      : (() => {
          const signatureStatus = verifyWorkoutLogPrescription(log, calculatedFrom);
          if (signatureStatus === "signed") {
            return {
              label: "Signed",
              variant: "success" as const,
              title: "The displayed 1RMs match this log's stored prescription signature.",
            };
          }
          if (signatureStatus === "mismatch") {
            return {
              label: "Mismatch",
              variant: "destructive" as const,
              title: "The displayed 1RMs do not match this log's stored prescription signature.",
            };
          }
          return {
            label: "Unsigned",
            variant: "warning" as const,
            title: "This older workout log has no stored prescription signature.",
          };
        })();

  const shiftDays =
    editDate != null
      ? daysBetween(
          format(displayDate, "yyyy-MM-dd"),
          format(editDate, "yyyy-MM-dd"),
        )
      : 0;
  const canCascade = onUpdateDateOverride != null && laterUnfinishedDayCount > 0;

  function handleSaveDateOverride() {
    if (editDate == null || editReason.trim().length === 0 || onUpdateDateOverride == null) return;
    onUpdateDateOverride(
      {
        date: format(editDate, "yyyy-MM-dd"),
        reason: editReason.trim(),
      },
      { cascade: shiftLaterDays },
    );
    setDatePopoverOpen(false);
  }

  function handleRemoveDateOverride() {
    // Clearing one day's reschedule is always a single-day fix — cascading an
    // undo would drag days the lifter never asked to move.
    onUpdateDateOverride?.(null);
    setDatePopoverOpen(false);
  }

  function handleMarkNotStarted() {
    if (log == null || onUpdateLog == null) return;
    if (!confirmingReset) {
      setConfirmingReset(true);
      return;
    }
    onUpdateLog(emptyNotStartedLog(day, weightUnit));
    setConfirmingReset(false);
  }

  function getSetLog(
    exerciseIndex: number,
    setIndex: number,
  ): SetLog | undefined {
    return log?.exerciseLogs[exerciseIndex]?.setLogs[setIndex];
  }

  function getWarmUpSetLog(
    exerciseIndex: number,
    setIndex: number,
  ): SetLog | undefined {
    return log?.exerciseLogs[exerciseIndex]?.warmUpSetLogs?.[setIndex];
  }

  function startEditing(exIdx: number, setIdx: number, isWarmUp: boolean) {
    const setLog = isWarmUp
      ? getWarmUpSetLog(exIdx, setIdx)
      : getSetLog(exIdx, setIdx);
    setEditingSet({ exerciseIndex: exIdx, setIndex: setIdx, isWarmUp });
    setEditWeight(setLog?.actualWeight != null ? String(setLog.actualWeight) : "");
    setEditReps(setLog?.actualReps != null ? String(setLog.actualReps) : "");
    setEditDifficulty(setLog?.difficulty ?? null);
    setEditNotes(setLog?.notes ?? "");
  }

  function cancelEditing() {
    setEditingSet(null);
  }

  function saveEdit() {
    if (editingSet == null || log == null || onUpdateLog == null) return;
    const { exerciseIndex, setIndex, isWarmUp } = editingSet;

    const updatedLog: WorkoutLog = {
      ...log,
      exerciseLogs: log.exerciseLogs.map((exLog, exIdx) => {
        if (exIdx !== exerciseIndex) return exLog;

        if (isWarmUp) {
          const warmUpSetLogs = (exLog.warmUpSetLogs ?? []).map((sl, slIdx) => {
            if (slIdx !== setIndex) return sl;
            return {
              ...sl,
              actualWeight: parseNullableFloat(editWeight),
              actualReps: parseNullableInt(editReps),
              difficulty: editDifficulty,
              notes: editNotes,
            };
          });
          return { ...exLog, warmUpSetLogs };
        }

        const setLogs = exLog.setLogs.map((sl, slIdx) => {
          if (slIdx !== setIndex) return sl;
          return {
            ...sl,
            actualWeight: parseNullableFloat(editWeight),
            actualReps: parseNullableInt(editReps),
            difficulty: editDifficulty,
            notes: editNotes,
          };
        });
        return { ...exLog, setLogs };
      }),
    };

    onUpdateLog(updatedLog);
    setEditingSet(null);
  }

  const isEditing = (exIdx: number, setIdx: number, isWarmUp: boolean) =>
    editingSet != null &&
    editingSet.exerciseIndex === exIdx &&
    editingSet.setIndex === setIdx &&
    editingSet.isWarmUp === isWarmUp;

  return (
    <div className="min-h-dvh pb-8">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-background/90 backdrop-blur-sm border-b px-4 py-3">
        <div className="max-w-lg mx-auto">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground mb-1 -ml-2 h-7"
            onClick={onBack}
          >
            <ArrowLeft className="h-4 w-4 mr-1" />
            Back
          </Button>
            <div className="flex items-center justify-between">
            <div>
              <h1 className="text-lg font-bold">
                {week.title} —{" "}
                {day.label ?? (day.type === "lower" ? "Lower" : "Upper")}
              </h1>
              <div className="flex items-center gap-1.5">
                <Popover
                  open={canOpenDatePopover ? datePopoverOpen : false}
                  onOpenChange={(open) => {
                    if (!canOpenDatePopover) return;
                    if (open) {
                      setEditDate(dateOverride != null
                        ? parse(dateOverride.date, "yyyy-MM-dd", new Date())
                        : originalDate);
                      setEditReason(dateOverride?.reason ?? "");
                      setShiftLaterDays(true);
                    }
                    setDatePopoverOpen(open);
                  }}
                >
                  <PopoverTrigger asChild>
                    <button
                      disabled={!canOpenDatePopover}
                      className={cn(
                        "flex items-center gap-1 text-xs transition-colors",
                        dateOverride != null
                          ? "text-amber-400 bg-amber-500/10 rounded px-1.5 py-0.5"
                          : canOpenDatePopover
                            ? "text-muted-foreground hover:text-foreground"
                            : "text-muted-foreground",
                      )}
                    >
                      <CalendarDays className="h-3 w-3" />
                      {displayDate.toLocaleDateString("en-US", {
                        weekday: "long",
                        month: "long",
                        day: "numeric",
                      })}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-4 space-y-3" align="start">
                    {dateOverride != null && (
                      <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
                        <div className="text-[10px] text-amber-400/70 mb-0.5">Reason for reschedule</div>
                        <div className="text-xs text-amber-300">{dateOverride.reason}</div>
                      </div>
                    )}
                    {onUpdateDateOverride != null && (
                      <>
                        <Calendar
                          mode="single"
                          selected={editDate}
                          onSelect={(d) => { if (d != null) setEditDate(d); }}
                          initialFocus
                        />
                        <Input
                          value={editReason}
                          onChange={(e) => setEditReason(e.target.value)}
                          placeholder="Reason for rescheduling..."
                          className="text-sm h-8"
                        />
                        {canCascade && (
                          <label className="flex cursor-pointer items-start gap-2 rounded-lg border bg-secondary/40 p-2.5">
                            <input
                              type="checkbox"
                              checked={shiftLaterDays}
                              onChange={(e) => setShiftLaterDays(e.target.checked)}
                              className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                            />
                            <span className="min-w-0">
                              <span className="block text-xs font-medium">
                                Shift the rest of the plan
                              </span>
                              <span className="block text-[10px] text-muted-foreground">
                                {shiftDays === 0
                                  ? `Keeps the ${laterUnfinishedDayCount} later workout${
                                      laterUnfinishedDayCount === 1 ? "" : "s"
                                    } in step with this one.`
                                  : `Moves ${laterUnfinishedDayCount} later workout${
                                      laterUnfinishedDayCount === 1 ? "" : "s"
                                    } by ${shiftDays > 0 ? "+" : ""}${shiftDays} day${
                                      Math.abs(shiftDays) === 1 ? "" : "s"
                                    }. Completed days stay put.`}
                              </span>
                            </span>
                          </label>
                        )}
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            className="h-7 text-xs"
                            disabled={editDate == null || editReason.trim().length === 0}
                            onClick={handleSaveDateOverride}
                          >
                            Save
                          </Button>
                          {dateOverride != null && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-destructive hover:text-destructive"
                              onClick={handleRemoveDateOverride}
                            >
                              Remove
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs"
                            onClick={() => setDatePopoverOpen(false)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </>
                    )}
                  </PopoverContent>
                </Popover>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {done && (
                onUpdateLog != null && log != null ? (
                  <Badge
                    variant={confirmingUndo ? "destructive" : "success"}
                    className="cursor-pointer select-none"
                    onClick={handleCompletedBadgeTap}
                  >
                    {confirmingUndo ? "Tap again to undo" : "Completed"}
                  </Badge>
                ) : (
                  <Badge variant="success">Completed</Badge>
                )
              )}
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0 text-muted-foreground"
                onClick={() => setShow1RM((prev) => !prev)}
                title={show1RM ? "Hide estimated 1RM" : "Show estimated 1RM"}
              >
                {show1RM ? (
                  <Eye className="h-4 w-4" />
                ) : (
                  <EyeOff className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-lg mx-auto px-4 mt-4">
        <Card className={`mb-4 ${done ? "border-emerald-800/30 bg-emerald-950/10" : "border-primary/30 bg-primary/5"}`}>
          <CardContent className="p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Calculated from 1RMs
              </div>
              <div className="flex items-center gap-1.5">
                <Badge
                  variant={calculationBadge.variant}
                  className="text-[10px]"
                  title={calculationBadge.title}
                >
                  {calculationBadge.label}
                </Badge>
                {done && (
                  <Badge variant="outline" className="text-[10px]">
                    Locked
                  </Badge>
                )}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {calculatedFromRows.map(([lift, name, value]) => (
                <div key={lift} className="min-w-0 rounded-md border border-border/60 bg-background/60 px-2 py-1.5">
                  <div className="truncate text-[10px] text-muted-foreground" title={name}>
                    {name}
                  </div>
                  <div className="whitespace-nowrap text-sm font-bold">
                    {formatTrainingMaxValue(value)}
                    <span className="ml-0.5 text-[10px] font-medium text-muted-foreground">
                      {calculatedFrom.weightUnit}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Action buttons */}
        {!done && onStartWorkout != null && onMarkComplete != null && (
          <div className="mb-6 space-y-2">
            <div className="flex gap-3">
              <Button size="lg" className="flex-1" onClick={onStartWorkout}>
                {log?.startedAt != null ? "Continue Workout" : "Start Workout"}
              </Button>
              <Button
                variant="outline"
                size="lg"
                onClick={() => onMarkComplete(
                  log != null
                    ? { ...log, completed: true, completedAt: new Date().toISOString() }
                    : emptyLog(day),
                )}
              >
                Mark Done
              </Button>
            </div>
            {log?.startedAt != null && onUpdateLog != null && (
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="flex-1 gap-1.5 text-muted-foreground"
                  onClick={handleMarkNotStarted}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {confirmingReset ? "Discard Partial Log" : "Mark Not Started"}
                </Button>
                {confirmingReset && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => setConfirmingReset(false)}
                  >
                    <X className="h-3.5 w-3.5" />
                    Cancel
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Workout notes */}
        {day.notes.length > 0 && (
          <Card className="mb-4 border-amber-800/30 bg-amber-950/20">
            <CardContent className="p-3">
              {day.notes.map((note, i) => (
                <p key={i} className="text-xs text-amber-300">
                  {note}
                </p>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Exercises */}
        <div className="space-y-3">
          {day.exercises.map((exercise, exIdx) => (
            <Card key={exIdx}>
              <CardHeader className="pb-0">
                <div className="flex items-center gap-2">
                  <CardTitle className="text-sm">{exercise.name}</CardTitle>
                  {exercise.isMainLift && (
                    <Badge
                      variant="outline"
                      className="text-[10px] text-primary border-primary/30"
                    >
                      Main
                    </Badge>
                  )}
                </div>
                {exercise.hasWarmUp && getWarmUpSetsForExercise(exercise, weightUnit).length === 0 && (
                  <p className="text-[10px] text-muted-foreground">
                    Warm up first
                  </p>
                )}
                {exercise.mainLift != null && linearProgression != null && (
                  <LinearRaisePicker
                    lift={exercise.mainLift}
                    progression={linearProgression}
                  />
                )}
                {previousSessions != null && previousSessions.length > 0 && (() => {
                  const historyRows = previousSessions
                    .map((session) => ({
                      weekNumber: session.weekNumber,
                      summary: formatLoggedSets(session.log.exerciseLogs[exIdx]),
                    }))
                    .filter(
                      (row): row is { weekNumber: number; summary: string } =>
                        row.summary != null,
                    );
                  const warning = progressionWarningForExercise(
                    exercise,
                    previousSessions.map(
                      (session) => session.log.exerciseLogs[exIdx],
                    ),
                    weightUnit,
                  );
                  if (historyRows.length === 0 && warning == null) return null;
                  return (
                    <div className="space-y-1">
                      {historyRows.length > 0 && (
                        <div className="mt-0.5">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">
                            Previous sessions ({weightUnit})
                          </p>
                          {historyRows.map((row, rowIdx) => (
                            <p
                              key={row.weekNumber}
                              className={
                                rowIdx === 0
                                  ? "text-[10px] font-medium text-primary/80"
                                  : "text-[10px] text-muted-foreground"
                              }
                            >
                              W{row.weekNumber}: {row.summary}
                            </p>
                          ))}
                        </div>
                      )}
                      {warning != null && (
                        <p
                          className={cn(
                            "rounded-md border p-2 text-[10px]",
                            warning.severity === "stall"
                              ? "border-red-800/40 bg-red-950/20 text-red-300"
                              : "border-amber-800/30 bg-amber-950/20 text-amber-300",
                          )}
                        >
                          {warning.message}
                        </p>
                      )}
                    </div>
                  );
                })()}
                {(() => {
                  const reference =
                    exercise.controlOf != null
                      ? controlReferences?.[exercise.controlOf]
                      : undefined;
                  if (reference == null) return null;
                  return (
                    <div className="mt-0.5">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground/60">
                        Reference ({weightUnit})
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Heavy {reference.liftName} this week:{" "}
                        {reference.heavySummary ??
                          (reference.heavyPrescribed != null
                            ? `${reference.heavyPrescribed} planned`
                            : "—")}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        Guide: pause work starts around {reference.guideStart}{" "}
                        (70% of 1RM), then rises with the weeks.
                      </p>
                    </div>
                  );
                })()}
              </CardHeader>

              <CardContent className="pt-2">
                {/* Warm-up + working sets */}
                {(() => {
                  const warmUps = getWarmUpSetsForExercise(exercise, weightUnit);
                  const hasAnySets = warmUps.length > 0 || exercise.sets.length > 0;

                  if (!hasAnySets) return null;

                  return (
                    <div className="divide-y divide-border/50">
                      {/* Warm-up sets */}
                      {warmUps.map((wuSet, wuIdx) => {
                        const wuLog = getWarmUpSetLog(exIdx, wuIdx);
                        const editing = isEditing(exIdx, wuIdx, true);
                        const canEdit = logHasStarted && onUpdateLog != null;
                        return (
                          <div key={`wu-${wuIdx}`} className="py-2 opacity-50">
                            <div
                              className={`flex items-center justify-between ${canEdit ? "cursor-pointer hover:bg-secondary/50 -mx-2 px-2 rounded-lg" : ""}`}
                              onClick={() => {
                                if (canEdit) startEditing(exIdx, wuIdx, true);
                              }}
                            >
                              {(() => {
                                const frozenWeight = wuLog?.prescribedWeight ?? wuSet.weight;
                                return (
                                  <>
                                    <div className="flex items-center gap-3">
                                      <span className="text-[10px] text-muted-foreground w-5 text-right">
                                        W{wuIdx + 1}
                                      </span>
                                      <div>
                                        <span className="text-sm">
                                          {frozenWeight} {weightUnit}
                                        </span>
                                        <span className="text-sm text-muted-foreground ml-2">
                                          × {wuSet.targetReps}
                                        </span>
                                      </div>
                                    </div>
                                    {wuLog != null && (wuLog.actualReps != null || wuLog.actualWeight != null) && (
                                      <div className="text-right">
                                        <span className="text-xs text-emerald-400 font-medium">
                                          {wuLog.actualReps != null ? `Did ${wuLog.actualReps}` : ""}
                                          {wuLog.actualWeight != null ? ` @ ${wuLog.actualWeight} ${weightUnit}` : ""}
                                        </span>
                                        {wuLog.actualReps != null && wuLog.actualReps <= 12 && (() => {
                                          const w = wuLog.actualWeight ?? frozenWeight;
                                          if (w == null) return null;
                                          const est = estimate1RM(w, wuLog.actualReps);
                                          if (est == null) return null;
                                          return <span className="text-[10px] text-primary/70 ml-1">[{est.toFixed(1)}]</span>;
                                        })()}
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                            {wuLog != null && wuLog.notes.length > 0 && (
                              <p className="text-[10px] text-muted-foreground/70 ml-8 mt-0.5">{wuLog.notes}</p>
                            )}
                            {editing && (
                              <SetEditForm
                                weightPlaceholder={(() => { const w = wuLog?.prescribedWeight ?? wuSet.weight; return w != null ? String(w) : "Weight"; })()}
                                editWeight={editWeight}
                                editReps={editReps}
                                editDifficulty={editDifficulty}
                                editNotes={editNotes}
                                onChangeWeight={setEditWeight}
                                onChangeReps={setEditReps}
                                onChangeDifficulty={setEditDifficulty}
                                onChangeNotes={setEditNotes}
                                onSave={saveEdit}
                                onCancel={cancelEditing}
                              />
                            )}
                          </div>
                        );
                      })}

                      {/* Working sets */}
                      {exercise.sets.map((set, setIdx) => {
                        const setLog = getSetLog(exIdx, setIdx);
                        const editing = isEditing(exIdx, setIdx, false);
                        const canEdit = logHasStarted && onUpdateLog != null;
                        return (
                          <div key={setIdx} className="py-2">
                            <div
                              className={`flex items-center justify-between ${canEdit ? "cursor-pointer hover:bg-secondary/50 -mx-2 px-2 rounded-lg" : ""}`}
                              onClick={() => {
                                if (canEdit) startEditing(exIdx, setIdx, false);
                              }}
                            >
                              {(() => {
                                const frozenWeight = setLog?.prescribedWeight ?? set.weight;
                                return (
                                  <>
                                    <div className="flex items-center gap-3">
                                      <span className="text-xs text-muted-foreground w-5 text-right">
                                        {setIdx + 1}
                                      </span>
                                      <div>
                                        {frozenWeight != null && (
                                          <span className="text-base font-bold">
                                            {frozenWeight} {weightUnit}
                                          </span>
                                        )}
                                        <span
                                          className={`text-sm ${frozenWeight != null ? "text-muted-foreground ml-2" : "text-foreground/80"}`}
                                        >
                                          × {set.targetReps}
                                        </span>
                                        {show1RM && (() => {
                                          const est = estimateFromPrescription(frozenWeight, set.targetReps);
                                          if (est == null) return null;
                                          return (
                                            <span className="text-[10px] text-primary/70 ml-2">
                                              ≈ 1RM {format1RM(est, weightUnit)}
                                            </span>
                                          );
                                        })()}
                                      </div>
                                    </div>

                                    {setLog != null && (setLog.actualReps != null || setLog.actualWeight != null) && (
                                      <div className="text-right">
                                        <span className="text-sm text-emerald-400 font-medium">
                                          {setLog.actualReps != null ? `Did ${setLog.actualReps}` : ""}
                                          {setLog.actualWeight != null ? ` @ ${setLog.actualWeight} ${weightUnit}` : ""}
                                        </span>
                                        {setLog.actualReps != null && setLog.actualReps <= 12 && (() => {
                                          const w = setLog.actualWeight ?? frozenWeight;
                                          if (w == null) return null;
                                          const est = estimate1RM(w, setLog.actualReps);
                                          if (est == null) return null;
                                          return <span className="text-[10px] text-primary/70 ml-1">[{est.toFixed(1)}]</span>;
                                        })()}
                                        {setLog.difficulty != null && (
                                          <span
                                            className={`text-[10px] ml-1.5 ${DIFFICULTY_COLORS[setLog.difficulty]}`}
                                          >
                                            {DIFFICULTY_LABELS[setLog.difficulty]}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                            {setLog != null && setLog.notes.length > 0 && (
                              <p className="text-[10px] text-muted-foreground/70 ml-8 mt-0.5">{setLog.notes}</p>
                            )}
                            {editing && (
                              <SetEditForm
                                weightPlaceholder={(() => { const w = setLog?.prescribedWeight ?? set.weight; return w != null ? String(w) : "Weight"; })()}
                                editWeight={editWeight}
                                editReps={editReps}
                                editDifficulty={editDifficulty}
                                editNotes={editNotes}
                                onChangeWeight={setEditWeight}
                                onChangeReps={setEditReps}
                                onChangeDifficulty={setEditDifficulty}
                                onChangeNotes={setEditNotes}
                                onSave={saveEdit}
                                onCancel={cancelEditing}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* Week 5 rep projections */}
                {week.weekNumber === 5 &&
                  exercise.isMainLift &&
                  bodyWeight != null &&
                  sex != null &&
                  (() => {
                    const testSet = exercise.sets.find(
                      (s) => s.targetReps === "1-4",
                    );
                    if (testSet == null) return null;
                    const weight = testSet.weight;
                    if (weight == null) return null;
                    const lift =
                      exercise.mainLift ?? liftFromExerciseName(exercise.name);
                    if (lift == null) return null;

                    const projections = [1, 2, 3, 4]
                      .map((reps) => {
                        const est = estimate1RM(weight, reps);
                        if (est == null) return null;
                        return {
                          reps,
                          est1RM: est,
                          classification: classifyStrength(
                            est,
                            bodyWeight,
                            sex,
                            lift,
                          ),
                        };
                      })
                      .filter(
                        (
                          p,
                        ): p is {
                          reps: number;
                          est1RM: number;
                          classification: ReturnType<typeof classifyStrength>;
                        } => p != null,
                      );

                    return (
                      <div className="mt-3 rounded-lg bg-secondary/30 border border-border/50 p-3 space-y-2">
                        <div className="text-xs font-medium text-muted-foreground">
                          If you hit...
                        </div>
                        {projections.map((p, i) => {
                          const levelUp =
                            i > 0 &&
                            p.classification.level !==
                              projections[i - 1].classification.level;
                          return (
                            <div
                              key={p.reps}
                              className={`flex items-center justify-between text-xs ${
                                levelUp
                                  ? "bg-emerald-950/30 border border-emerald-800/40 rounded-md px-2 py-1.5 -mx-1"
                                  : ""
                              }`}
                            >
                              <span>
                                <span className="font-medium">
                                  {p.reps}
                                </span>{" "}
                                rep{p.reps > 1 ? "s" : ""}{" "}
                                <span className="text-muted-foreground">
                                  → ~{p.est1RM.toFixed(1)} {weightUnit}
                                </span>
                              </span>
                              <span>
                                <span
                                  className={`font-bold ${LEVEL_COLORS[p.classification.level]}`}
                                >
                                  {p.classification.level}
                                </span>
                                {p.classification.progressToNext != null &&
                                  p.classification.nextLevel != null && (
                                    <span className="text-muted-foreground/70 ml-1">
                                      ({p.classification.progressToNext.toFixed(1)}%
                                      → {p.classification.nextLevel})
                                    </span>
                                  )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}

                {exercise.sets.length === 0 && (
                  <p className="text-xs text-muted-foreground py-1">
                    No prescribed sets — do as needed
                  </p>
                )}

                {/* Exercise notes */}
                {exercise.notes.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-border/50">
                    {exercise.notes.map((note, i) => (
                      <p key={i} className="text-[10px] text-muted-foreground">
                        {note}
                      </p>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Session notes — editable at any time, even before starting */}
        {onUpdateLog != null ? (
          <SessionNotesCard
            key={`${weekIndex}-${dayIndex}`}
            initialNotes={log?.notes ?? ""}
            onSave={(notes) => {
              onUpdateLog({
                ...(log ?? emptyNotStartedLog(day, weightUnit)),
                notes,
              });
            }}
          />
        ) : (
          log != null &&
          log.notes.length > 0 && (
            <Card className="mt-4">
              <CardContent className="p-3">
                <p className="text-xs text-muted-foreground mb-1">
                  Session notes
                </p>
                <p className="text-sm whitespace-pre-wrap">{log.notes}</p>
              </CardContent>
            </Card>
          )
        )}
      </div>
    </div>
  );
});
