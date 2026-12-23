export type WeightUnit = "kg" | "lb";

export type ProgramType = "six-week" | "linear";

export type LinearVariant = "control" | "power" | "hypertrophy" | "three-day";

export const LINEAR_VARIANT_LABELS: Record<LinearVariant, string> = {
  control: "Control",
  power: "Power",
  hypertrophy: "Hypertrophy",
  "three-day": "3-Day",
};

export const DEFAULT_LINEAR_WEEK_COUNT = 8;

export type Sex = "male" | "female";

export type MainLift = "bench" | "squat" | "deadlift";

export type MainLiftNameMap = Partial<Record<MainLift, string>>;

export type MainLiftExerciseMap = Partial<Record<MainLift, string>>;

export const DEFAULT_MAIN_LIFT_NAMES: Record<MainLift, string> = {
  bench: "Bench Press",
  squat: "Squat",
  deadlift: "Deadlift",
};

export type ExerciseCategory = "upper" | "lower" | "accessory";

export interface ExerciseDefinition {
  id: string;
  name: string;
  category: ExerciseCategory;
  createdAt: string;
  archived?: boolean;
  /** How Max sets the machine up (seat, pins), shown on every gym step of this exercise. */
  setup?: string;
}

export type ExerciseMaxSource = "manual" | "cycle" | "workout";

export interface ExerciseMaxEntry {
  id: string;
  exerciseId: string;
  value: number;
  unit: WeightUnit;
  date: string;
  source: ExerciseMaxSource;
  createdAt: string;
  notes?: string;
}

export type HorizontalPull = "Dumbbell Row" | "Barbell Row" | "Machine Row";
export type ShoulderExercise =
  | "Seated Dumbbell OHP"
  | "Standing Dumbbell OHP"
  | "Military Press"
  | "Lateral Dumbbell Raise";
export type VerticalPull =
  | "Weighted Pull-up"
  | "Weighted Chin-up"
  | "Lat Pulldown";

export const HORIZONTAL_PULL_OPTIONS: HorizontalPull[] = [
  "Dumbbell Row",
  "Barbell Row",
  "Machine Row",
];
export const SHOULDER_OPTIONS: ShoulderExercise[] = [
  "Seated Dumbbell OHP",
  "Standing Dumbbell OHP",
  "Military Press",
  "Lateral Dumbbell Raise",
];
export const VERTICAL_PULL_OPTIONS: VerticalPull[] = [
  "Weighted Pull-up",
  "Weighted Chin-up",
  "Lat Pulldown",
];

export interface ProgramInputs {
  /** Cycles saved before program selection existed have no programType → "six-week". */
  programType?: ProgramType;
  /** Required when programType is "linear". */
  linearVariant?: LinearVariant;
  /** Linear only: number of scheduled weeks; extendable while the cycle runs. */
  linearWeekCount?: number;
  /**
   * Linear only: chosen week-over-week weight changes per main lift, in the
   * cycle's weight unit, keyed by week number (2+). Weeks without an entry
   * use the default plate increment (+2.5 kg / +5 lb).
   */
  linearIncrements?: Partial<Record<MainLift, Record<number, number>>>;
  startDate: string;
  weightUnit: WeightUnit;
  bench1RM: number;
  squat1RM: number;
  deadlift1RM: number;
  mainLiftNames?: MainLiftNameMap;
  mainLiftExerciseIds?: MainLiftExerciseMap;
  horizontalPull: HorizontalPull;
  shoulderExercise: ShoulderExercise;
  verticalPull: VerticalPull;
  horizontalPull1RM?: number;
  shoulderExercise1RM?: number;
  verticalPull1RM?: number;
}

export function programTypeFromInputs(
  inputs: Pick<ProgramInputs, "programType"> | undefined,
): ProgramType {
  return inputs?.programType ?? "six-week";
}

export function linearVariantFromInputs(
  inputs: Pick<ProgramInputs, "linearVariant"> | undefined,
): LinearVariant {
  return inputs?.linearVariant ?? "control";
}

export interface UserProfile {
  bodyWeight?: number;
  sex?: Sex;
  /**
   * When it was last changed on a device. In a merge the newer profile wins
   * (one with a time beats one without); profiles saved before it existed
   * have none and fall back to the side the merge prefers.
   */
  updatedAt?: string;
}

export interface ProgramSet {
  weight: number | null;
  targetReps: string;
}

export interface ProgramExercise {
  name: string;
  isMainLift: boolean;
  mainLift?: MainLift;
  /**
   * Linear control days: the main lift this pause variation mirrors
   * (Pause Squat → squat). Drives the heavy-day/guide reference display.
   */
  controlOf?: MainLift;
  hasWarmUp: boolean;
  sets: ProgramSet[];
  notes: string[];
}

export interface WorkoutDay {
  dayOffset: number;
  type: "lower" | "upper";
  /** Display name, e.g. "Heavy Lower" — falls back to Lower/Upper when absent. */
  label?: string;
  exercises: ProgramExercise[];
  notes: string[];
}

export interface ProgramWeek {
  weekNumber: number;
  title: string;
  subtitle: string;
  workoutDays: WorkoutDay[];
}

export interface Program {
  inputs: ProgramInputs;
  weeks: ProgramWeek[];
}

export type Difficulty = 1 | 2 | 3 | 4 | 5;

export interface SetLog {
  actualReps: number | null;
  difficulty: Difficulty | null;
  actualWeight: number | null;
  /** Snapshot of the prescribed weight at the time the set was logged. */
  prescribedWeight?: number | null;
  notes: string;
}

export interface ExerciseLog {
  setLogs: SetLog[];
  warmUpSetLogs?: SetLog[];
}

export interface WorkoutLog {
  completed: boolean;
  startedAt: string | null;
  completedAt: string | null;
  exerciseLogs: ExerciseLog[];
  notes: string;
  /** 1RM inputs used to calculate this day's prescription. */
  calculatedFrom?: TrainingMaxSnapshot;
  /** Deterministic fingerprint binding the calculation snapshot to prescribed weights. */
  prescriptionSignature?: string;
  /** Last local mutation timestamp used to resolve synced undo/reset actions. */
  updatedAt?: string;
}

export interface TrainingMaxSnapshot {
  weightUnit: WeightUnit;
  bench1RM: number;
  squat1RM: number;
  deadlift1RM: number;
  mainLiftNames?: MainLiftNameMap;
  mainLiftExerciseIds?: MainLiftExerciseMap;
}

export interface FreeTrainingExerciseLog {
  exerciseId: string;
  setLogs: SetLog[];
  notes: string;
}

export type GymLetter = "A" | "B";

export type GymSlotStatus = "pending" | "done" | "skipped";

export interface GymTarget {
  /** null: no history and no start weight, the lifter picks it. */
  weight: number | null;
  reps: number[];
  /** Why this target, in words ("La vez pasada salió 3×6 con 70 → +5"). */
  reason: string;
  /** A lighter target for tired legs: it never moves the progression, up or down. */
  light?: boolean;
}

/** primary / alternative: the plan's movements. custom: anything else, named by the lifter. */
export type GymChoice = "primary" | "alternative" | "custom";

export interface GymSlotLog {
  slotId: string;
  choice: GymChoice;
  /** Name of the exercise when choice is "custom" («Press inclinado con barra»). */
  customName?: string;
  exerciseId: string;
  status: GymSlotStatus;
  target: GymTarget;
  /** Working weight right now (starts at the target, the lifter can change it). */
  weight: number | null;
  /** The lifter's note about this exercise today («el banco se movía»). Set notes live in SetLog.notes. */
  note?: string;
}

export type GymEventKind =
  | "start"
  | "alternative"
  | "primary"
  | "custom"
  | "later"
  | "now"
  | "skip"
  | "back"
  | "done"
  | "finish"
  | "reopen";

/** What happened and when: the record of busy stations and reorders. */
export interface GymEvent {
  at: string;
  kind: GymEventKind;
  slotId?: string;
}

export interface GymSessionLog {
  letter: GymLetter;
  /** The lifter said the legs are tired (football, soreness): lighter leg targets today. */
  tiredLegs?: boolean;
  /**
   * Light week (gym/lightWeek.ts): true, this session is light; false, the
   * lifter turned the light week down. Absent in every other week.
   */
  lightWeek?: boolean;
  /** Version of the plan in src/gym/gymPlan.ts this session followed. */
  planVersion: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** The lifter's note about the whole session. */
  note?: string;
  /** Slots still to do, in the order they will be done; the first is the current one. */
  queue: string[];
  slots: Record<string, GymSlotLog>;
  events: GymEvent[];
}

export interface FreeTrainingDay {
  id: string;
  date: string;
  exerciseLogs: FreeTrainingExerciseLog[];
  /** Raw log text, one exercise per line; source of truth for exerciseLogs when present. */
  text?: string;
  /** Present when the day is an A/B gym session (see src/gym/). */
  gym?: GymSessionLog;
  /**
   * Set by an edit made outside the app (gym/gymEdit.ts): `base` is the
   * updatedAt of the last version the app wrote, `over` those of the outside
   * edits made on top of it before this one, `at` its own. It only counts
   * while `at` is the day's updatedAt, so any later edit in the app cancels it.
   */
  edited?: { base: string; over: string[]; at: string };
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface DateOverride {
  date: string;
  reason: string;
  updatedAt?: string;
}

export interface CycleData {
  id: string;
  name: string;
  inputs: ProgramInputs;
  workoutLogs: Record<string, WorkoutLog>;
  dateOverrides?: Record<string, DateOverride>;
  createdAt: string;
  /** Last cycle-level settings mutation. Workout logs carry their own timestamps. */
  updatedAt?: string;
  /**
   * When this cycle last became the current one: created, or picked with
   * "Set as current". When two devices hold different current cycles, the
   * one picked last stays current. Cycles saved before it existed use
   * createdAt.
   */
  currentSince?: string;
}

export interface DeletedCycle {
  cycleId: string;
  deletedAt: string;
}

export interface DeletedFreeTrainingDay {
  dayId: string;
  deletedAt: string;
  /**
   * The day as it was when deleted, so the trash can bring it back (see
   * trash.ts). Dropped after TRASH_DAYS; the tombstone itself stays forever.
   */
  day?: FreeTrainingDay;
}

export interface DeletedDateOverride {
  cycleId: string;
  overrideKey: string;
  deletedAt: string;
}

export interface AppData {
  currentCycle: CycleData | null;
  history: CycleData[];
  profile: UserProfile;
  exercises: Record<string, ExerciseDefinition>;
  exerciseMaxes: ExerciseMaxEntry[];
  freeTrainingDays: FreeTrainingDay[];
  deletedCycles: DeletedCycle[];
  deletedFreeTrainingDays: DeletedFreeTrainingDay[];
  deletedDateOverrides: DeletedDateOverride[];
}
