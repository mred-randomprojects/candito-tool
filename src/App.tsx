import { useState, useMemo, useCallback, useTransition, useEffect, useRef } from "react";
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import type {
  ProgramInputs,
  CycleData,
  WorkoutLog,
  UserProfile,
  DateOverride,
  AppData,
  ExerciseCategory,
  ExerciseDefinition,
  ExerciseMaxEntry,
  FreeTrainingDay,
  MainLift,
  MainLiftExerciseMap,
  DeletedCycle,
  DeletedDateOverride,
  DeletedFreeTrainingDay,
} from "./types";
import { programTypeFromInputs } from "./types";
import { generateProgram } from "./programEngine";
import {
  archiveCycle,
  clearSafetyCopy,
  loadHistory,
  loadSafetyCopy,
  renameCycleInHistory,
  updateCycleInHistory,
  saveProfile,
  saveSafetyCopy,
  loadAppData,
  saveAppData,
  StorageQuotaError,
  type SafetyCopy,
} from "./storage";
import { nothingToRestore, restoreFromBackup } from "./backup";
import { describeDataLoss, detectDataLoss } from "./dataLoss";
import { safetyCopyAfterMerge } from "./safetyCopy";
import { cloudDocWarning } from "./cloudDocSize";
import {
  buildManualMaxEntriesForInputs,
  createExercise,
  ensureExerciseData,
  preferredUnitFromData,
} from "./exerciseCatalog";
import { AuthProvider, useAuth } from "./auth";
import { useCloudSync } from "./useCloudSync";
import { useConsoleCommands } from "./useConsoleCommands";
import { useOnlineStatus } from "./useOnlineStatus";
import { applyAppUpdate, useAppUpdateReady } from "./pwa";
import { logKeyFor, planReschedule } from "./schedule";
import {
  removeDeletedDateOverride,
  upsertDeletedCycle,
  upsertDeletedDateOverride,
  upsertDeletedFreeTrainingDay,
} from "./deletedAppEntities";
import { SetupForm } from "./components/SetupForm";
import { ProgramOverview } from "./components/ProgramOverview";
import {
  ActiveWorkoutRoute,
  EditCycleRoute,
  FreeTrainingDayRoute,
  GymSessionRoute,
  WorkoutRoute,
} from "./components/appRoutes";
import { CycleHistory } from "./components/CycleHistory";
import type { RestoreOutcome } from "./components/BackupCard";
import { LoginPage } from "./components/LoginPage";
import { AccountPage } from "./components/AccountPage";
import { BottomTabs } from "./components/BottomTabs";
import { AppStatusBar } from "./components/AppStatusBar";
import { ExerciseLibrary } from "./components/ExerciseLibrary";
import { FreeTrainingPage } from "./components/FreeTrainingPage";
import { GymHome } from "./components/GymPage";
import { pruneTrash, restoredDay, trashedDays, TRASH_DAYS, type TrashedDay } from "./trash";
import { HistoryPage } from "./components/HistoryPage";
import { createGymDay, gymLogOf, loggedSetCount } from "./gym/gymSession";
import { lightWeekChoice } from "./gym/lightWeek";
import { launchPath } from "./gym/openSession";
import { stopRestOf } from "./gym/restTimer";
import type { GymLetter } from "./types";
import { ROUTINE_TEMPLATES, templateText } from "./routineTemplates";
import type { RoutineTemplate } from "./routineTemplates";
import { formatTrainingDate, localDateString } from "./trainingDate";
import { withLinearIncrement } from "./linearProgram";
import { recalculateIncompleteWorkoutLogs } from "./recalculateCycle";
import { markWeekCompleteLogs } from "./weekCompletion";
import { editedProfile, mergeExerciseMaxes } from "./mergeAppData";
import { tombstoneCycleDateOverrides } from "./dateOverrideMaintenance";
import { snapshotFromInputs } from "./trainingMaxSnapshot";
import { Loader2 } from "lucide-react";
import { interceptSave } from "cmd-s";
import { submitClosestForm } from "./formSubmit";

function App() {
  return (
    <AuthProvider>
      <StatusBarBackdrop />
      <AuthGate />
    </AuthProvider>
  );
}

/**
 * As an iPhone home-screen app the page is drawn under the clock and the
 * Dynamic Island. index.css keeps every page below them; this strip keeps what
 * scrolls past from showing behind the clock. Zero height everywhere else.
 */
function StatusBarBackdrop() {
  return <div aria-hidden className="fixed inset-x-0 top-0 z-30 h-[env(safe-area-inset-top)] bg-background" />;
}

function AuthGate() {
  const { user, loading, signedInBefore } = useAuth();

  // Training is read from localStorage, so a device that has signed in before
  // goes straight into the app and lets Firebase catch up in the background.
  // Blocking on the auth handshake meant a gym with no signal got a spinner
  // (or a sign-in wall) with a full training log sitting right there on disk.
  if (user == null && !signedInBefore) {
    if (loading) {
      return (
        <div className="min-h-dvh flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      );
    }
    return <LoginPage />;
  }

  return <AuthenticatedApp />;
}

/** Adds new max entries; one with an id already present replaces it. */
function mergeMaxEntries(
  existing: ExerciseMaxEntry[],
  additions: ExerciseMaxEntry[],
): ExerciseMaxEntry[] {
  return mergeExerciseMaxes(additions, existing, "local");
}

function AuthenticatedApp() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const initialAppData = useMemo(() => loadAppData(), []);

  const [cycleData, setCycleData] = useState<CycleData | null>(() =>
    initialAppData.currentCycle,
  );
  const [history, setHistory] = useState<CycleData[]>(() => initialAppData.history);
  const [viewingArchive, setViewingArchive] = useState<CycleData | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile>(() => initialAppData.profile);
  const [exercises, setExercises] = useState<AppData["exercises"]>(
    () => initialAppData.exercises,
  );
  const [exerciseMaxes, setExerciseMaxes] = useState<ExerciseMaxEntry[]>(
    () => initialAppData.exerciseMaxes,
  );
  const [freeTrainingDays, setFreeTrainingDays] = useState<FreeTrainingDay[]>(
    () => initialAppData.freeTrainingDays,
  );
  const [deletedCycles, setDeletedCycles] = useState<DeletedCycle[]>(
    () => initialAppData.deletedCycles,
  );
  const [deletedFreeTrainingDays, setDeletedFreeTrainingDays] = useState<
    DeletedFreeTrainingDay[]
  >(() => initialAppData.deletedFreeTrainingDays);
  const [deletedDateOverrides, setDeletedDateOverrides] = useState<
    DeletedDateOverride[]
  >(() => initialAppData.deletedDateOverrides);
  const appDataRef = useRef<AppData>(initialAppData);
  // Back to today's session if it was on screen when iPhone closed the app.
  const [firstPath] = useState(() => launchPath(initialAppData.freeTrainingDays, localDateString()));
  const [, startTransition] = useTransition();
  const [safetyCopy, setSafetyCopyState] = useState<
    (SafetyCopy & { persisted: boolean }) | null
  >(() => {
    const stored = loadSafetyCopy();
    return stored != null ? { ...stored, persisted: true } : null;
  });
  const safetyCopyRef = useRef(safetyCopy);
  const setSafetyCopy = useCallback(
    (copy: (SafetyCopy & { persisted: boolean }) | null) => {
      safetyCopyRef.current = copy;
      setSafetyCopyState(copy);
    },
    [],
  );
  /** The last delete, kept in memory so it can be undone. */
  const [undoDelete, setUndoDelete] = useState<{ label: string; backup: AppData } | null>(
    null,
  );

  const activeCycle = viewingArchive ?? cycleData;
  const isReadOnly = viewingArchive != null;
  const showBottomTabs = [
    "/gym",
    "/historial",
    "/history",
    "/overview",
    "/free-training",
    "/exercises",
    "/account",
  ].includes(location.pathname);

  const inputs = activeCycle?.inputs;
  const program = useMemo(
    () => (inputs != null ? generateProgram(inputs) : null),
    [inputs],
  );

  const appData = useMemo<AppData>(
    () => ensureExerciseData({
      currentCycle: cycleData,
      history,
      profile,
      exercises,
      exerciseMaxes,
      freeTrainingDays,
      deletedCycles,
      deletedFreeTrainingDays,
      deletedDateOverrides,
    }),
    [
      cycleData,
      history,
      profile,
      exercises,
      exerciseMaxes,
      freeTrainingDays,
      deletedCycles,
      deletedFreeTrainingDays,
      deletedDateOverrides,
    ],
  );

  useEffect(() => {
    appDataRef.current = appData;
  }, [appData]);

  const applyAppData = useCallback((next: AppData) => {
    const normalized = ensureExerciseData(next);
    appDataRef.current = normalized;
    setCycleData(normalized.currentCycle);
    setHistory(normalized.history);
    setProfile(normalized.profile);
    setExercises(normalized.exercises);
    setExerciseMaxes(normalized.exerciseMaxes);
    setFreeTrainingDays(normalized.freeTrainingDays);
    setDeletedCycles(normalized.deletedCycles);
    setDeletedFreeTrainingDays(normalized.deletedFreeTrainingDays);
    setDeletedDateOverrides(normalized.deletedDateOverrides);
    setViewingArchive((prev) => {
      if (prev == null) return null;
      const archived = normalized.history.find((cycle) => cycle.id === prev.id);
      if (archived != null) return archived;
      if (normalized.currentCycle?.id === prev.id) return null;
      return null;
    });
  }, []);

  const saveAndApplyAppData = useCallback(
    (next: AppData): boolean => {
      const normalized = ensureExerciseData(next);
      try {
        saveAppData(normalized);
        setStorageError(null);
      } catch (e: unknown) {
        if (e instanceof StorageQuotaError) {
          setStorageError(e.message);
          return false;
        }
        throw e;
      }
      applyAppData(normalized);
      return true;
    },
    [applyAppData],
  );

  useEffect(() => {
    try {
      saveAppData(appData);
    } catch (e: unknown) {
      if (e instanceof StorageQuotaError) {
        setStorageError(e.message);
      } else {
        throw e;
      }
    }
  }, [appData]);

  // Every merge the cloud imposes on this device comes through here. When it
  // takes something away (a delete on another device, a wipe by a bad write),
  // the data from just before is kept as a safety copy that can be restored,
  // together with anything an earlier copy still holds.
  const applyCloudData = useCallback(
    (next: AppData): boolean => {
      const copy = safetyCopyAfterMerge(
        safetyCopyRef.current,
        appDataRef.current,
        next,
        new Date().toISOString(),
      );
      if (copy != null) setSafetyCopy({ ...copy, persisted: saveSafetyCopy(copy) });
      return saveAndApplyAppData(next);
    },
    [saveAndApplyAppData, setSafetyCopy],
  );

  /** Brings back what `backup` has and this device lacks (see backup.ts). */
  const restoreData = useCallback(
    (backup: AppData): RestoreOutcome => {
      const result = restoreFromBackup(appDataRef.current, backup, {
        now: new Date().toISOString(),
      });
      if (nothingToRestore(result.restored)) {
        return { restored: result.restored, saved: true };
      }
      return { restored: result.restored, saved: saveAndApplyAppData(result.data) };
    },
    [saveAndApplyAppData],
  );

  const dismissSafetyCopy = useCallback(() => {
    clearSafetyCopy();
    setSafetyCopy(null);
  }, [setSafetyCopy]);

  const restoreSafetyCopy = useCallback(() => {
    const copy = safetyCopyRef.current;
    if (copy == null) return;
    if (restoreData(copy.data).saved) dismissSafetyCopy();
  }, [restoreData, dismissSafetyCopy]);

  // What the safety copy holds that this device no longer does.
  const safetyCopyLoss = useMemo(
    () => (safetyCopy != null ? detectDataLoss(safetyCopy.data, appData) : null),
    [safetyCopy, appData],
  );
  useEffect(() => {
    // Everything it held is back here (synced back, or never applied).
    if (safetyCopy != null && safetyCopyLoss == null) dismissSafetyCopy();
  }, [safetyCopy, safetyCopyLoss, dismissSafetyCopy]);

  const undoLastDelete = useCallback(() => {
    if (undoDelete == null) return;
    if (restoreData(undoDelete.backup).saved) setUndoDelete(null);
  }, [undoDelete, restoreData]);

  const {
    cloudError,
    dismissCloudError,
    cloudSyncing,
    cloudPending,
    cloudDocBytes,
    forceCloudSync,
  } = useCloudSync({ user, appData, appDataRef, saveAndApplyAppData: applyCloudData });
  const [cloudDocWarningDismissed, setCloudDocWarningDismissed] = useState(false);
  const cloudDocNotice = cloudDocWarningDismissed ? null : cloudDocWarning(cloudDocBytes);
  const online = useOnlineStatus();
  const updateReady = useAppUpdateReady();

  useConsoleCommands({ appDataRef, saveAndApplyAppData });

  // ⌘S / Ctrl+S, instead of the browser's "Save page" dialog. Inside a form it
  // submits that form. Anywhere else the data is already on this device —
  // every change writes itself — so it nudges the cloud (the same push as the
  // sync button) and confirms, or repeats the storage error if the last write
  // did not land. Top of the screen: the tab bar owns the bottom.
  const signedIn = user != null;
  useEffect(
    () =>
      interceptSave({
        position: "top",
        onSave: () => {
          if (submitClosestForm(document.activeElement)) return;
          if (signedIn) forceCloudSync();
          return storageError ?? "Saved";
        },
      }),
    [signedIn, forceCloudSync, storageError],
  );

  const withQuotaGuard = useCallback(
    (fn: () => void) => {
      try {
        setStorageError(null);
        fn();
      } catch (e: unknown) {
        if (e instanceof StorageQuotaError) {
          setStorageError(e.message);
        } else {
          throw e;
        }
      }
    },
    [],
  );

  const defaultCycleName = `Cycle ${history.length + (cycleData != null ? 1 : 0) + 1}`;

  const handleNewCycle = useCallback(() => {
    setViewingArchive(null);
    navigate("/setup");
  }, [navigate]);

  const handleSetup = useCallback(
    (inputs: ProgramInputs, cycleName: string, updatedProfile: UserProfile) => {
      withQuotaGuard(() => {
        const nextProfile = editedProfile(profile, updatedProfile, new Date().toISOString());
        saveProfile(nextProfile);
        setProfile(nextProfile);

        // Archive current cycle before creating new one
        if (cycleData != null) {
          archiveCycle(cycleData);
        }
        const createdAt = new Date().toISOString();
        const newCycle: CycleData = {
          id: crypto.randomUUID(),
          name: cycleName,
          inputs,
          workoutLogs: {},
          createdAt,
          updatedAt: createdAt,
          currentSince: createdAt,
        };
        setCycleData(newCycle);
        setViewingArchive(null);
        setHistory(loadHistory());
        navigate("/overview");
      });
    },
    [withQuotaGuard, navigate, cycleData, profile],
  );

  const updateLog = useCallback(
    (cycleId: string, weekIndex: number, dayIndex: number, log: WorkoutLog) => {
      withQuotaGuard(() => {
        const updatedAt = new Date().toISOString();
        startTransition(() => {
          setCycleData((prev) => {
            if (prev == null || prev.id !== cycleId) return prev;
            const key = `w${weekIndex}-d${dayIndex}`;
            return {
              ...prev,
              workoutLogs: {
                ...prev.workoutLogs,
                [key]: { ...log, updatedAt },
              },
            };
          });
        });
      });
    },
    [withQuotaGuard, startTransition],
  );

  const markWeekComplete = useCallback(
    (weekIndex: number) => {
      if (program == null || cycleData == null) return;
      const week = program.weeks[weekIndex];
      const calculatedFrom = snapshotFromInputs(cycleData.inputs);
      withQuotaGuard(() => {
        const updatedAt = new Date().toISOString();
        startTransition(() => {
          setCycleData((prev) => {
            if (prev == null) return prev;
            return {
              ...prev,
              workoutLogs: markWeekCompleteLogs(
                prev.workoutLogs,
                week,
                weekIndex,
                calculatedFrom,
                updatedAt,
              ),
            };
          });
        });
      });
    },
    [program, cycleData, withQuotaGuard, startTransition],
  );

  const handleRenameCurrent = useCallback(
    (newName: string) => {
      withQuotaGuard(() => {
        startTransition(() => {
          setCycleData((prev) => {
            if (prev == null) return prev;
            return { ...prev, name: newName, updatedAt: new Date().toISOString() };
          });
        });
      });
    },
    [withQuotaGuard, startTransition],
  );

  const handleRenameArchived = useCallback(
    (cycleId: string, newName: string) => {
      withQuotaGuard(() => {
        renameCycleInHistory(cycleId, newName);
        setHistory(loadHistory());
      });
    },
    [withQuotaGuard],
  );

  const handleDeleteArchived = useCallback(
    (cycleId: string) => {
      const deleted = appDataRef.current.history.find((cycle) => cycle.id === cycleId);
      if (deleted != null) {
        setUndoDelete({
          label: `Deleted ${deleted.name}.`,
          backup: ensureExerciseData({ history: [deleted] }),
        });
      }
      withQuotaGuard(() => {
        setDeletedCycles((prev) =>
          upsertDeletedCycle(prev, {
            cycleId,
            deletedAt: new Date().toISOString(),
          }),
        );
        setHistory((prev) => prev.filter((cycle) => cycle.id !== cycleId));
        setViewingArchive((prev) => (prev?.id === cycleId ? null : prev));
      });
    },
    [withQuotaGuard],
  );

  const handleViewCycle = useCallback(
    (cycle: CycleData) => {
      if (cycleData != null && cycle.id === cycleData.id) {
        setViewingArchive(null);
      } else {
        setViewingArchive(cycle);
      }
      navigate("/overview");
    },
    [cycleData, navigate],
  );

  const handleDeleteCurrent = useCallback(() => {
    if (cycleData == null) return;
    const cycleId = cycleData.id;
    setUndoDelete({
      label: `Deleted ${cycleData.name}.`,
      backup: ensureExerciseData({ currentCycle: cycleData }),
    });
    withQuotaGuard(() => {
      setDeletedCycles((prev) =>
        upsertDeletedCycle(prev, {
          cycleId,
          deletedAt: new Date().toISOString(),
        }),
      );
      setCycleData(null);
      setHistory((prev) => prev.filter((cycle) => cycle.id !== cycleId));
      setViewingArchive((prev) => (prev?.id === cycleId ? null : prev));
    });
  }, [cycleData, withQuotaGuard]);

  const handleSetAsCurrent = useCallback(
    (cycle: CycleData) => {
      withQuotaGuard(() => {
        if (cycleData != null) {
          archiveCycle(cycleData);
        }
        // Without its own timestamp the choice lost every merge to the cycle
        // created later, and the next sync put that one back as current.
        setCycleData({ ...cycle, currentSince: new Date().toISOString() });
        setViewingArchive(null);
        setHistory((prev) => {
          const next = prev.filter(
            (historyCycle) =>
              historyCycle.id !== cycle.id &&
              historyCycle.id !== cycleData?.id,
          );
          return cycleData != null && cycleData.id !== cycle.id
            ? [...next, cycleData]
            : next;
        });
      });
    },
    [cycleData, withQuotaGuard],
  );

  const handleUpdateTrainingInputs = useCallback(
    (
      bench: number,
      squat: number,
      deadlift: number,
      mainLiftExerciseIds: Required<MainLiftExerciseMap>,
      mainLiftNames: Record<MainLift, string>,
    ) => {
      if (cycleData == null) return;
      withQuotaGuard(() => {
        const updatedAt = new Date().toISOString();
        const inputs = {
          ...cycleData.inputs,
          bench1RM: bench,
          squat1RM: squat,
          deadlift1RM: deadlift,
          mainLiftExerciseIds,
          mainLiftNames,
        };
        setExerciseMaxes((existing) =>
          mergeMaxEntries(
            existing,
            buildManualMaxEntriesForInputs(cycleData.id, inputs, updatedAt),
          ),
        );
        startTransition(() => {
          setCycleData((prev) => {
            if (prev == null) return prev;
            return {
              ...prev,
              inputs,
              updatedAt,
              workoutLogs: recalculateIncompleteWorkoutLogs(prev, inputs),
            };
          });
        });
      });
    },
    [cycleData, withQuotaGuard, startTransition],
  );

  const handleSetLinearWeekCount = useCallback(
    (cycleId: string, weekCount: number) => {
      if (!Number.isFinite(weekCount) || weekCount < 1) return;
      withQuotaGuard(() => {
        const updatedAt = new Date().toISOString();
        startTransition(() => {
          setCycleData((prev) => {
            if (prev == null || prev.id !== cycleId) return prev;
            return {
              ...prev,
              updatedAt,
              inputs: { ...prev.inputs, linearWeekCount: Math.floor(weekCount) },
            };
          });
        });
      });
    },
    [withQuotaGuard, startTransition],
  );

  const handleSetLinearIncrement = useCallback(
    (cycleId: string, lift: MainLift, weekNumber: number, increment: number) => {
      withQuotaGuard(() => {
        const updatedAt = new Date().toISOString();
        startTransition(() => {
          setCycleData((prev) => {
            if (prev == null || prev.id !== cycleId) return prev;
            const inputs = withLinearIncrement(prev.inputs, lift, weekNumber, increment);
            if (inputs === prev.inputs) return prev;
            return {
              ...prev,
              inputs,
              updatedAt,
              workoutLogs: recalculateIncompleteWorkoutLogs(prev, inputs),
            };
          });
        });
      });
    },
    [withQuotaGuard, startTransition],
  );

  const handleRecalculateRemaining = useCallback(() => {
    if (cycleData == null) return;
    withQuotaGuard(() => {
      startTransition(() => {
        setCycleData((prev) => {
          if (prev == null) return prev;
          return {
            ...prev,
            workoutLogs: recalculateIncompleteWorkoutLogs(prev, prev.inputs),
          };
        });
      });
    });
  }, [cycleData, withQuotaGuard, startTransition]);

  /**
   * Reschedules a workout. With `cascade`, every later unfinished day moves by
   * the same number of days, so pushing Monday to Wednesday pushes the rest of
   * the plan with it instead of stranding one session out of sequence.
   */
  const handleUpdateDateOverride = useCallback(
    (
      cycleId: string,
      weekIndex: number,
      dayIndex: number,
      override: DateOverride | null,
      cascade = false,
    ) => {
      withQuotaGuard(() => {
        const updatedAt = new Date().toISOString();
        const targetCycle =
          cycleData != null && cycleData.id === cycleId ? cycleData : null;
        const plan: Record<string, DateOverride | null> =
          cascade && override != null && targetCycle != null
            ? planReschedule(
                generateProgram(targetCycle.inputs),
                targetCycle,
                weekIndex,
                dayIndex,
                override.date,
                override.reason,
                true,
              )
            : { [logKeyFor(weekIndex, dayIndex)]: override };
        const keys = Object.keys(plan);

        setDeletedDateOverrides((prevOverrides) =>
          keys.reduce(
            (next, key) =>
              plan[key] != null
                ? removeDeletedDateOverride(next, cycleId, key)
                : upsertDeletedDateOverride(next, {
                    cycleId,
                    overrideKey: key,
                    deletedAt: updatedAt,
                  }),
            prevOverrides,
          ),
        );
        startTransition(() => {
          setCycleData((prev) => {
            if (prev == null || prev.id !== cycleId) return prev;
            const overrides = { ...(prev.dateOverrides ?? {}) };
            keys.forEach((key) => {
              const next = plan[key];
              if (next != null) {
                overrides[key] = { ...next, updatedAt };
              } else {
                delete overrides[key];
              }
            });
            return { ...prev, dateOverrides: overrides };
          });
        });
      });
    },
    [withQuotaGuard, startTransition, cycleData],
  );

  const handleEditCycle = useCallback(
    (cycleId: string, inputs: ProgramInputs, cycleName: string, updatedProfile: UserProfile) => {
      withQuotaGuard(() => {
        const updatedAt = new Date().toISOString();
        const nextProfile = editedProfile(profile, updatedProfile, updatedAt);
        saveProfile(nextProfile);
        setProfile(nextProfile);
        setExerciseMaxes((prev) =>
          mergeMaxEntries(
            prev,
            buildManualMaxEntriesForInputs(cycleId, inputs, updatedAt),
          ),
        );

        // Date overrides are corrections to a specific schedule. When the
        // start date moves, they would pin workouts to the old dates, so
        // clear them (with tombstones, or other devices resurrect them).
        const editedCycle =
          cycleData != null && cycleData.id === cycleId
            ? cycleData
            : history.find((cycle) => cycle.id === cycleId);
        const rescheduled =
          editedCycle != null &&
          editedCycle.inputs.startDate !== inputs.startDate &&
          Object.keys(editedCycle.dateOverrides ?? {}).length > 0;
        if (rescheduled) {
          setDeletedDateOverrides((prev) =>
            tombstoneCycleDateOverrides(editedCycle, prev, updatedAt)
              .deletedDateOverrides,
          );
        }

        if (cycleData != null && cycleData.id === cycleId) {
          setCycleData({
            ...cycleData,
            name: cycleName,
            inputs,
            updatedAt,
            workoutLogs: recalculateIncompleteWorkoutLogs(cycleData, inputs),
            ...(rescheduled ? { dateOverrides: undefined } : {}),
          });
        } else {
          updateCycleInHistory(cycleId, {
            name: cycleName,
            inputs,
            updatedAt,
            ...(rescheduled ? { dateOverrides: undefined } : {}),
          });
          setHistory(loadHistory());
        }
        setViewingArchive(null);
        navigate("/history");
      });
    },
    [withQuotaGuard, navigate, cycleData, history, profile],
  );

  const handleBackToHistory = useCallback(() => {
    setViewingArchive(null);
    navigate("/history");
  }, [navigate]);

  const handleAddExercise = useCallback(
    (name: string, category: ExerciseCategory) => {
      const trimmed = name.trim();
      if (trimmed.length === 0) return;
      withQuotaGuard(() => {
        const createdAt = new Date().toISOString();
        setExercises((prev) => {
          const duplicate = Object.values(prev).find(
            (exercise) =>
              exercise.name.toLowerCase() === trimmed.toLowerCase() &&
              exercise.archived !== true,
          );
          if (duplicate != null) return prev;
          const exercise = createExercise(trimmed, category, prev, createdAt);
          return { ...prev, [exercise.id]: exercise };
        });
      });
    },
    [withQuotaGuard],
  );

  const handleAddExerciseDefinitions = useCallback(
    (definitions: ExerciseDefinition[]) => {
      if (definitions.length === 0) return;
      withQuotaGuard(() => {
        setExercises((prev) => {
          const next = { ...prev };
          definitions.forEach((definition) => {
            if (next[definition.id] == null) next[definition.id] = definition;
          });
          return next;
        });
      });
    },
    [withQuotaGuard],
  );

  const handleSetExerciseSetup = useCallback(
    (exerciseId: string, setup: string) => {
      withQuotaGuard(() => {
        setExercises((prev) => {
          const current = prev[exerciseId];
          if (current == null) return prev;
          const trimmed = setup.trim();
          const next: ExerciseDefinition = { ...current, setup: trimmed };
          if (trimmed === "") delete next.setup;
          return { ...prev, [exerciseId]: next };
        });
      });
    },
    [withQuotaGuard],
  );

  const handleAddExerciseMax = useCallback(
    (
      exerciseId: string,
      value: number,
      unit: ExerciseMaxEntry["unit"],
      date: string,
      notes: string,
    ) => {
      if (value <= 0 || Number.isNaN(value)) return;
      if (exercises[exerciseId] == null) return;
      withQuotaGuard(() => {
        const createdAt = new Date().toISOString();
        const entry: ExerciseMaxEntry = {
          id: crypto.randomUUID(),
          exerciseId,
          value,
          unit,
          date,
          source: "manual",
          createdAt,
          ...(notes.trim().length > 0 ? { notes: notes.trim() } : {}),
        };
        setExerciseMaxes((prev) => mergeMaxEntries(prev, [entry]));
      });
    },
    [exercises, withQuotaGuard],
  );

  const handleStartFreeTrainingDay = useCallback(
    (templateId?: RoutineTemplate["id"]) => {
      const now = new Date().toISOString();
      const template =
        templateId === undefined
          ? undefined
          : ROUTINE_TEMPLATES.find((candidate) => candidate.id === templateId);
      const createdDay: FreeTrainingDay = {
        id: crypto.randomUUID(),
        date: localDateString(),
        exerciseLogs: [],
        notes: "",
        ...(template !== undefined
          ? { text: templateText(template, freeTrainingDays, exercises) }
          : {}),
        createdAt: now,
        updatedAt: now,
      };
      withQuotaGuard(() => {
        setFreeTrainingDays((prev) => [createdDay, ...prev]);
      });
      navigate(`/free-training/${createdDay.id}`);
    },
    [withQuotaGuard, navigate, freeTrainingDays, exercises],
  );

  const handleStartGymSession = useCallback(
    (letter: GymLetter) => {
      const now = new Date().toISOString();
      const { day, newExercises } = createGymDay(
        letter,
        freeTrainingDays,
        exercises,
        localDateString(),
        now,
        crypto.randomUUID(),
        lightWeekChoice(freeTrainingDays, localDateString()),
      );
      withQuotaGuard(() => {
        if (newExercises.length > 0) {
          setExercises((prev) => {
            const next = { ...prev };
            newExercises.forEach((exercise) => {
              if (next[exercise.id] == null) next[exercise.id] = exercise;
            });
            return next;
          });
        }
        setFreeTrainingDays((prev) => [day, ...prev]);
      });
      navigate(`/gym/${day.id}`);
    },
    [withQuotaGuard, navigate, freeTrainingDays, exercises],
  );

  const handleUpdateFreeTrainingDay = useCallback(
    (day: FreeTrainingDay) => {
      withQuotaGuard(() => {
        const updatedDay = {
          ...day,
          updatedAt: new Date().toISOString(),
        };
        setFreeTrainingDays((prev) => {
          const exists = prev.some((existing) => existing.id === updatedDay.id);
          if (!exists) return [updatedDay, ...prev];
          return prev.map((existing) =>
            existing.id === updatedDay.id ? updatedDay : existing,
          );
        });
      });
    },
    [withQuotaGuard],
  );

  const handleDeleteFreeTrainingDay = useCallback(
    (dayId: string) => {
      const deleted = appDataRef.current.freeTrainingDays.find((day) => day.id === dayId);
      // Every delete goes through here (the Gym card, the session, History):
      // anything with logged sets asks first, and keeps its data in the trash.
      if (deleted != null && loggedSetCount(deleted) > 0) {
        const gymLog = gymLogOf(deleted);
        const what = gymLog != null
          ? `el entrenamiento ${gymLog.letter} del ${formatTrainingDate(deleted.date)}`
          : `el entrenamiento del ${formatTrainingDate(deleted.date)}`;
        const ok = window.confirm(
          `¿Borrar ${what}? Tiene ${loggedSetCount(deleted)} series anotadas. Queda ${TRASH_DAYS} días en la papelera del Historial.`,
        );
        if (!ok) return;
      }
      stopRestOf(dayId);
      if (deleted != null) {
        const gym = gymLogOf(deleted);
        setUndoDelete({
          label:
            gym != null
              ? `Borraste el entrenamiento ${gym.letter} del ${formatTrainingDate(deleted.date)}.`
              : "Deleted the free-training day.",
          backup: ensureExerciseData({ freeTrainingDays: [deleted] }),
        });
      }
      withQuotaGuard(() => {
        setDeletedFreeTrainingDays((prev) =>
          upsertDeletedFreeTrainingDay(pruneTrash(prev), {
            dayId,
            deletedAt: new Date().toISOString(),
            ...(deleted != null ? { day: deleted } : {}),
          }),
        );
        setFreeTrainingDays((prev) => prev.filter((day) => day.id !== dayId));
      });
    },
    [withQuotaGuard],
  );

  const handleRestoreTrashed = useCallback(
    (trashed: TrashedDay) => {
      const { freeTrainingDays: days, deletedFreeTrainingDays: deleted } = appDataRef.current;
      const back = restoredDay(trashed, deleted, days, new Date().toISOString());
      withQuotaGuard(() => setFreeTrainingDays((prev) => [...prev, back]));
    },
    [withQuotaGuard],
  );

  // --- Render ---

  if (storageError != null) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4">
        <div className="max-w-sm text-center space-y-4">
          <div className="text-4xl">⚠️</div>
          <h2 className="text-lg font-bold text-destructive">Storage Full</h2>
          <p className="text-sm text-muted-foreground">{storageError}</p>
          <button
            className="text-sm text-primary underline"
            onClick={() => {
              setStorageError(null);
              navigate("/history");
            }}
          >
            Go to History to free up space
          </button>
        </div>
      </div>
    );
  }

  // Opening the app lands on the A/B gym mode: one tap to start a session.
  // Cycles and free training are one tap away on the tab bar.
  const homePath = "/gym";

  return (
    <>
      <Routes>
        <Route path="/" element={<Navigate to={firstPath} replace />} />

        <Route
          path="/setup"
          element={
            <SetupForm
              defaultCycleName={defaultCycleName}
              initialProfile={profile}
              exercises={exercises}
              exerciseMaxes={exerciseMaxes}
              onSubmit={handleSetup}
              onCancel={() => navigate("/history")}
            />
          }
        />

        <Route
          path="/edit/:cycleId"
          element={
            <EditCycleRoute
              cycleData={cycleData}
              history={history}
              profile={profile}
              exercises={exercises}
              exerciseMaxes={exerciseMaxes}
              onSubmit={handleEditCycle}
              onCancel={() => navigate("/history")}
            />
          }
        />

        <Route
          path="/overview"
          element={
            program != null && activeCycle != null ? (
              <ProgramOverview
                program={program}
                cycleData={activeCycle}
                exercises={exercises}
                exerciseMaxes={exerciseMaxes}
                bodyWeight={profile.bodyWeight}
                sex={profile.sex}
                onSelectWorkout={(wi, di) => navigate(`/workout/${wi}/${di}`)}
                onMarkWeekComplete={markWeekComplete}
                onNewCycle={handleNewCycle}
                onBack={handleBackToHistory}
                isReadOnly={isReadOnly}
                onRecalculateRemaining={!isReadOnly ? handleRecalculateRemaining : undefined}
                onUpdateTrainingInputs={!isReadOnly ? handleUpdateTrainingInputs : undefined}
                onSetLinearWeekCount={
                  !isReadOnly &&
                  activeCycle != null &&
                  programTypeFromInputs(activeCycle.inputs) === "linear"
                    ? (weekCount) =>
                        handleSetLinearWeekCount(activeCycle.id, weekCount)
                    : undefined
                }
              />
            ) : (
              <Navigate to="/history" replace />
            )
          }
        />

        <Route
          path="/workout/:weekIndex/:dayIndex"
          element={
            program != null && activeCycle != null ? (
              <WorkoutRoute
                program={program}
                activeCycle={activeCycle}
                profile={profile}
                isReadOnly={isReadOnly}
                updateLog={updateLog}
                updateDateOverride={handleUpdateDateOverride}
                updateLinearIncrement={handleSetLinearIncrement}
                navigate={navigate}
              />
            ) : (
              <Navigate to="/history" replace />
            )
          }
        />

        <Route
          path="/active/:weekIndex/:dayIndex"
          element={
            program != null && activeCycle != null && !isReadOnly ? (
              <ActiveWorkoutRoute
                program={program}
                activeCycle={activeCycle}
                updateLog={updateLog}
                navigate={navigate}
              />
            ) : (
              <Navigate to="/history" replace />
            )
          }
        />

        <Route
          path="/free-training/:dayId"
          element={
            <FreeTrainingDayRoute
              freeTrainingDays={freeTrainingDays}
              exercises={exercises}
              preferredUnit={preferredUnitFromData(appData)}
              updateTrainingDay={handleUpdateFreeTrainingDay}
              deleteTrainingDay={handleDeleteFreeTrainingDay}
              addExercises={handleAddExerciseDefinitions}
              navigate={navigate}
            />
          }
        />

        <Route
          path="/gym"
          element={
            <GymHome
              freeTrainingDays={freeTrainingDays}
              onStart={handleStartGymSession}
              onOpen={(dayId) => navigate(`/gym/${dayId}`)}
              onDelete={handleDeleteFreeTrainingDay}
              onHistory={() => navigate("/historial")}
            />
          }
        />

        <Route
          path="/historial"
          element={
            <HistoryPage
              freeTrainingDays={freeTrainingDays}
              exercises={exercises}
              onOpen={(day) =>
                navigate(gymLogOf(day) != null ? `/gym/${day.id}` : `/free-training/${day.id}`)
              }
              onDelete={handleDeleteFreeTrainingDay}
              trash={trashedDays(deletedFreeTrainingDays, freeTrainingDays)}
              onRestore={handleRestoreTrashed}
              onArchive={(path) => navigate(path)}
            />
          }
        />

        <Route
          path="/gym/:dayId"
          element={
            <GymSessionRoute
              freeTrainingDays={freeTrainingDays}
              exercises={exercises}
              updateTrainingDay={handleUpdateFreeTrainingDay}
              deleteTrainingDay={handleDeleteFreeTrainingDay}
              addExercises={handleAddExerciseDefinitions}
              setExerciseSetup={handleSetExerciseSetup}
              navigate={navigate}
            />
          }
        />

        <Route
          path="/free-training"
          element={
            <FreeTrainingPage
              exercises={exercises}
              freeTrainingDays={freeTrainingDays}
              preferredUnit={preferredUnitFromData(appData)}
              onStartTrainingDay={handleStartFreeTrainingDay}
              onOpenTrainingDay={(dayId) => navigate(`/free-training/${dayId}`)}
              onDeleteTrainingDay={handleDeleteFreeTrainingDay}
            />
          }
        />

        <Route
          path="/exercises"
          element={
            <ExerciseLibrary
              exercises={exercises}
              exerciseMaxes={exerciseMaxes}
              preferredUnit={preferredUnitFromData(appData)}
              onAddExercise={handleAddExercise}
              onAddMax={handleAddExerciseMax}
            />
          }
        />

        <Route
          path="/account"
          element={
            <AccountPage
              cloudSyncing={cloudSyncing}
              cloudDocBytes={cloudDocBytes}
              onForceSync={forceCloudSync}
              backup={{
                appData,
                safetyCopy,
                onRestore: restoreData,
              }}
            />
          }
        />

        <Route
          path="/history"
          element={
            <CycleHistory
              currentCycle={cycleData}
              history={history}
              onNewCycle={handleNewCycle}
              onViewCycle={handleViewCycle}
              onEditCycle={(cycle) => navigate(`/edit/${cycle.id}`)}
              onRenameCurrent={handleRenameCurrent}
              onRenameArchived={handleRenameArchived}
              onDeleteArchived={handleDeleteArchived}
              onDeleteCurrent={handleDeleteCurrent}
              onSetAsCurrent={handleSetAsCurrent}
            />
          }
        />

        {/* Catch-all: redirect unknown routes */}
        <Route path="*" element={<Navigate to={homePath} replace />} />
      </Routes>

      {(cloudError != null ||
        safetyCopyLoss != null ||
        undoDelete != null ||
        (cloudDocNotice != null && cloudError == null)) && (
        <div className="fixed left-0 right-0 top-[env(safe-area-inset-top)] z-50 flex flex-col">
          {cloudError != null && (
            <div className="bg-destructive p-3 text-center text-sm text-destructive-foreground">
              {cloudError}
              <button
                className="ml-2 underline"
                onClick={dismissCloudError}
              >
                Dismiss
              </button>
            </div>
          )}
          {cloudDocNotice != null && cloudError == null && (
            <div className="border-b border-amber-500/40 bg-amber-950 p-3 text-center text-sm text-amber-50">
              {cloudDocNotice}
              <button
                className="ml-2 underline"
                onClick={() => setCloudDocWarningDismissed(true)}
              >
                Dismiss
              </button>
            </div>
          )}
          {safetyCopy != null && safetyCopyLoss != null && (
            <div
              role="alert"
              className="border-b border-amber-500/40 bg-amber-950 p-3 text-center text-sm text-amber-50"
            >
              Sync removed {describeDataLoss(safetyCopyLoss)} from this device.{" "}
              {safetyCopy.persisted
                ? "A copy from just before is kept here."
                : "Storage is full, so the copy from just before lasts only until the app is closed."}
              <span className="mt-2 flex justify-center gap-4">
                <button className="font-semibold underline" onClick={restoreSafetyCopy}>
                  Restore it
                </button>
                <button className="underline" onClick={dismissSafetyCopy}>
                  Keep the change
                </button>
              </span>
            </div>
          )}
          {undoDelete != null && (
            <div className="border-b bg-card p-3 text-center text-sm">
              {undoDelete.label}
              <button className="ml-3 font-semibold text-primary underline" onClick={undoLastDelete}>
                Deshacer
              </button>
              <button
                className="ml-3 text-muted-foreground underline"
                onClick={() => setUndoDelete(null)}
              >
                Cerrar
              </button>
            </div>
          )}
        </div>
      )}

      <AppStatusBar
        offline={!online}
        cloudPending={cloudPending}
        cloudSyncing={cloudSyncing}
        updateReady={updateReady}
        onApplyUpdate={applyAppUpdate}
        aboveBar={showBottomTabs || location.pathname.startsWith("/gym/")}
      />

      {showBottomTabs && <BottomTabs />}
    </>
  );
}

export default App;
