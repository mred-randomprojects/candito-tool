import type { AppData } from "./types";
import { mergeAppData } from "./mergeAppData";
import { ensureExerciseData } from "./exerciseCatalog";
import {
  filterDeletedAppEntitiesFromAppData,
  mergeDeletedCycles,
  mergeDeletedDateOverrides,
  mergeDeletedFreeTrainingDays,
} from "./deletedAppEntities";

/**
 * What a cloud save writes: this device's data merged into the document
 * already in Firestore (`cloud`, null when there is none yet), local winning
 * ties. Tombstones from both sides are merged first and applied to both, so
 * a delete on either device sticks. Runs inside the save transaction.
 */
export function mergeForCloudSave(local: AppData, cloud: AppData | null): AppData {
  const deletedCycles = mergeDeletedCycles(
    local.deletedCycles ?? [],
    cloud?.deletedCycles ?? [],
  );
  const deletedFreeTrainingDays = mergeDeletedFreeTrainingDays(
    local.deletedFreeTrainingDays ?? [],
    cloud?.deletedFreeTrainingDays ?? [],
  );
  const deletedDateOverrides = mergeDeletedDateOverrides(
    local.deletedDateOverrides ?? [],
    cloud?.deletedDateOverrides ?? [],
  );
  const localData = filterDeletedAppEntitiesFromAppData(
    ensureExerciseData({
      ...local,
      deletedCycles,
      deletedFreeTrainingDays,
      deletedDateOverrides,
    }),
  );
  const cloudDataWithMergedDeletes =
    cloud == null
      ? null
      : filterDeletedAppEntitiesFromAppData(
          ensureExerciseData({
            ...cloud,
            deletedCycles,
            deletedFreeTrainingDays,
            deletedDateOverrides,
          }),
        );
  return cloudDataWithMergedDeletes == null
    ? localData
    : filterDeletedAppEntitiesFromAppData(
        ensureExerciseData(
          mergeAppData(localData, cloudDataWithMergedDeletes, "local"),
        ),
      );
}
