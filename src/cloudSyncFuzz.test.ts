import { describe, expect, it } from "vitest";
import { canonicalJson, sameContent } from "./canonicalJson";
import { cloudContentJson, planCloudSave, planCloudSnapshot } from "./cloudSyncPlan";
import { mergeAppData } from "./mergeAppData";
import { buildManualMaxEntriesForInputs, ensureExerciseData } from "./exerciseCatalog";
import {
  removeDeletedDateOverride,
  upsertDeletedCycle,
  upsertDeletedDateOverride,
  upsertDeletedFreeTrainingDay,
} from "./deletedAppEntities";
import { ReorderingDoc, seeded } from "./testing/fakeCloudDoc";
import type { AppData, CycleData, FreeTrainingDay, ProgramInputs, WorkoutLog } from "./types";

/*
 * Several devices make random edits, go offline and come back, while they
 * sync through one document that reorders its map keys on every read. The
 * sync rules (useCloudSync + saveCloudData, through cloudSyncPlan) must:
 * - go quiet once the edits stop (no write loop between devices),
 * - leave every device with the cloud's data,
 * - keep the newest copy of every workout log of a cycle that was not deleted.
 *
 * It found two bugs the hand-written cases missed: devices holding the same
 * tombstones in different orders rewrote the document back and forth
 * forever, and picking a cycle as current dropped the workouts logged on the
 * other device's copy of it.
 */

const inputs: ProgramInputs = {
  startDate: "2026-06-01",
  weightUnit: "kg",
  bench1RM: 100,
  squat1RM: 140,
  deadlift1RM: 180,
  horizontalPull: "Barbell Row",
  shoulderExercise: "Military Press",
  verticalPull: "Weighted Pull-up",
};

interface Device {
  local: AppData;
  online: boolean;
  /** The handshake has landed, so saves are on. */
  synced: boolean;
  /** useCloudSync's lastCloudJson. */
  lastCloudJson: string | null;
}

type SyncEvent = { device: number; kind: "handshake" | "save" | "snapshot" };

function runDevices(seed: number, deviceCount: number, edits: number) {
  const random = seeded(seed);
  const doc = new ReorderingDoc(seed * 7 + 1);
  let clock = Date.parse("2026-10-20T10:00:00.000Z");
  const now = () => new Date((clock += 1000)).toISOString();
  const pick = <T,>(items: T[]): T => items[Math.floor(random() * items.length)];
  const firstCycle: CycleData = {
    id: "c0",
    name: "Cycle 1",
    inputs,
    workoutLogs: {},
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
  const devices: Device[] = Array.from({ length: deviceCount }, () => ({
    local: ensureExerciseData({ currentCycle: firstCycle }),
    online: true,
    synced: false,
    lastCloudJson: null,
  }));
  const loggedVersions: Array<{ cycleId: string; key: string; log: WorkoutLog }> = [];
  const deletedCycleIds = new Set<string>();
  const queue: SyncEvent[] = devices.map((_, device) => ({ device, kind: "handshake" }));
  let steps = 0;

  function process(budget: number) {
    const limit = steps + budget;
    while (queue.length > 0 && steps < limit) {
      steps += 1;
      const { device: index, kind } = queue.shift()!;
      const device = devices[index];
      if (!device.online) continue;
      if (kind === "handshake") {
        const cloud = doc.read();
        device.lastCloudJson = cloud != null ? cloudContentJson(cloud) : null;
        const merged = cloud != null ? mergeAppData(device.local, cloud, "cloud") : device.local;
        if (!sameContent(device.local, merged)) device.local = ensureExerciseData(merged);
        device.synced = true;
        queue.push({ device: index, kind: "save" });
        continue;
      }
      if (!device.synced) continue;
      if (kind === "save") {
        if (device.lastCloudJson === canonicalJson(device.local)) continue;
        const plan = planCloudSave(device.local, doc.read());
        if (plan.write) {
          doc.write(plan.merged);
          devices.forEach((other, otherIndex) => {
            if (other.online && other.synced) queue.push({ device: otherIndex, kind: "snapshot" });
          });
        }
        device.lastCloudJson = canonicalJson(plan.merged);
        if (!sameContent(device.local, plan.merged)) {
          device.local = ensureExerciseData(plan.merged);
          queue.push({ device: index, kind: "save" });
        }
      } else {
        const cloud = doc.read();
        if (cloud == null) continue;
        const plan = planCloudSnapshot(device.local, cloud);
        device.lastCloudJson = plan.cloudJson;
        if (plan.applyLocally) device.local = ensureExerciseData(plan.merged);
        if (plan.applyLocally || plan.upload) queue.push({ device: index, kind: "save" });
      }
    }
  }

  function edit(index: number) {
    const device = devices[index];
    const data = device.local;
    const current = data.currentCycle;
    const roll = random();
    let next: AppData | null = null;
    if (roll < 0.08) {
      device.online = !device.online;
      if (device.online) {
        device.synced = false;
        queue.push({ device: index, kind: "handshake" });
      }
    } else if (roll < 0.45 && current != null) {
      const key = `w${Math.floor(random() * 3)}-d${Math.floor(random() * 3)}`;
      const updatedAt = now();
      const log: WorkoutLog = {
        completed: random() < 0.5,
        startedAt: updatedAt,
        completedAt: null,
        exerciseLogs: [
          {
            setLogs: [
              {
                actualReps: Math.floor(random() * 10),
                actualWeight: 100,
                difficulty: null,
                prescribedWeight: 100,
                notes: "",
              },
            ],
          },
        ],
        notes: `device ${index} at ${updatedAt}`,
        updatedAt,
      };
      loggedVersions.push({ cycleId: current.id, key, log });
      next = { ...data, currentCycle: { ...current, workoutLogs: { ...current.workoutLogs, [key]: log } } };
    } else if (roll < 0.52 && current != null) {
      // "Mark week complete" on a day with no log: no updatedAt.
      const key = `w${Math.floor(random() * 3)}-d${Math.floor(random() * 3)}`;
      if (current.workoutLogs[key] == null) {
        const log: WorkoutLog = {
          completed: true,
          startedAt: null,
          completedAt: now(),
          exerciseLogs: [],
          notes: "",
        };
        next = { ...data, currentCycle: { ...current, workoutLogs: { ...current.workoutLogs, [key]: log } } };
      }
    } else if (roll < 0.6 && current != null) {
      // Three 1RM entries with the same date and createdAt: ties in the sort.
      next = {
        ...data,
        exerciseMaxes: [
          ...data.exerciseMaxes,
          ...buildManualMaxEntriesForInputs(current.id, inputs, now()),
        ],
      };
    } else if (roll < 0.67 && data.history.length > 0) {
      const chosen = pick(data.history);
      next = {
        ...data,
        currentCycle: { ...chosen, currentSince: now() },
        history: [
          ...data.history.filter((cycle) => cycle.id !== chosen.id),
          ...(current != null ? [current] : []),
        ],
      };
    } else if (roll < 0.72) {
      const createdAt = now();
      const id = `c${clock}`;
      next = {
        ...data,
        currentCycle: { id, name: id, inputs, workoutLogs: {}, createdAt, updatedAt: createdAt, currentSince: createdAt },
        history: [...data.history, ...(current != null ? [current] : [])],
      };
    } else if (roll < 0.75 && data.history.length > 1) {
      const victim = pick(data.history);
      deletedCycleIds.add(victim.id);
      next = {
        ...data,
        history: data.history.filter((cycle) => cycle.id !== victim.id),
        deletedCycles: upsertDeletedCycle(data.deletedCycles, { cycleId: victim.id, deletedAt: now() }),
      };
    } else if (roll < 0.8) {
      next = { ...data, profile: { ...data.profile, bodyWeight: 70 + Math.floor(random() * 20) } };
    } else if (roll < 0.84) {
      const updatedAt = now();
      const edited = data.freeTrainingDays.length > 0 && random() < 0.5 ? pick(data.freeTrainingDays) : null;
      const day: FreeTrainingDay =
        edited != null
          ? { ...edited, text: `edited at ${updatedAt}`, updatedAt }
          : {
              id: `f${clock}`,
              date: `2026-10-1${Math.floor(random() * 3)}`,
              exerciseLogs: [],
              text: `logged at ${updatedAt}`,
              notes: "",
              // Same createdAt on purpose: ties in the sort.
              createdAt: `2026-10-20T00:00:0${Math.floor(random() * 3)}.000Z`,
              updatedAt,
            };
      next = { ...data, freeTrainingDays: [...data.freeTrainingDays.filter((d) => d.id !== day.id), day] };
    } else if (roll < 0.86 && data.freeTrainingDays.length > 0) {
      const victim = pick(data.freeTrainingDays);
      next = {
        ...data,
        freeTrainingDays: data.freeTrainingDays.filter((day) => day.id !== victim.id),
        deletedFreeTrainingDays: upsertDeletedFreeTrainingDay(data.deletedFreeTrainingDays, {
          dayId: victim.id,
          deletedAt: now(),
        }),
      };
    } else if (roll < 0.9 && current != null) {
      const key = `w0-d${Math.floor(random() * 3)}`;
      const overrides = { ...(current.dateOverrides ?? {}) };
      if (random() < 0.6) {
        overrides[key] = { date: `2026-10-1${Math.floor(random() * 9)}`, reason: "", updatedAt: now() };
        next = {
          ...data,
          currentCycle: { ...current, dateOverrides: overrides },
          deletedDateOverrides: removeDeletedDateOverride(data.deletedDateOverrides, current.id, key),
        };
      } else if (overrides[key] != null) {
        delete overrides[key];
        next = {
          ...data,
          currentCycle: {
            ...current,
            dateOverrides: Object.keys(overrides).length > 0 ? overrides : undefined,
          },
          deletedDateOverrides: upsertDeletedDateOverride(data.deletedDateOverrides, {
            cycleId: current.id,
            overrideKey: key,
            deletedAt: now(),
          }),
        };
      }
    } else {
      process(Math.floor(random() * 20));
      return;
    }
    if (next != null) {
      device.local = ensureExerciseData(next);
      queue.push({ device: index, kind: "save" });
    }
    process(Math.floor(random() * 6));
  }

  for (let i = 0; i < edits; i++) edit(Math.floor(random() * deviceCount));

  // Everyone comes back online and the edits stop.
  devices.forEach((device, index) => {
    if (device.online) return;
    device.online = true;
    device.synced = false;
    queue.push({ device: index, kind: "handshake" });
  });
  const writesBeforeQuiet = doc.writes;
  process(2000);

  const cloud = doc.read();
  const cloudData = cloud != null ? mergeAppData(cloud, cloud, "cloud") : null;
  const cycles = new Map(
    cloudData != null
      ? [...(cloudData.currentCycle != null ? [cloudData.currentCycle] : []), ...cloudData.history].map(
          (cycle) => [cycle.id, cycle],
        )
      : [],
  );
  const newest = new Map<string, { cycleId: string; key: string; log: WorkoutLog }>();
  for (const version of loggedVersions) {
    const id = `${version.cycleId}/${version.key}`;
    const known = newest.get(id);
    if (known == null || known.log.updatedAt! < version.log.updatedAt!) newest.set(id, version);
  }
  const lostLogs = [...newest.values()]
    .filter(({ cycleId }) => !deletedCycleIds.has(cycleId))
    .filter(({ cycleId, key, log }) => cycles.get(cycleId)?.workoutLogs[key]?.notes !== log.notes)
    .map(({ cycleId, key }) => `${cycleId}/${key}`);

  return {
    settled: queue.length === 0,
    writesAfterEdits: doc.writes - writesBeforeQuiet,
    converged:
      cloudData != null &&
      devices.every((device) => sameContent(mergeAppData(device.local, device.local, "cloud"), cloudData)),
    lostLogs,
  };
}

describe("several devices editing at random", () => {
  for (let seed = 1; seed <= 30; seed++) {
    it(`settles, converges and keeps every newest log (seed ${seed})`, () => {
      const run = runDevices(seed, 2 + (seed % 3), 80);

      expect(run.settled).toBe(true);
      expect(run.writesAfterEdits).toBeLessThanOrEqual(deviceWritesBound(seed));
      expect(run.converged).toBe(true);
      expect(run.lostLogs).toEqual([]);
    });
  }
});

/** After the edits stop, each device may still owe the cloud a write or two. */
function deviceWritesBound(seed: number): number {
  return 2 * (2 + (seed % 3));
}
