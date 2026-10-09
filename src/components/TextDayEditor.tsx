import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ExerciseDefinition,
  FreeTrainingDay,
  FreeTrainingExerciseLog,
  WeightUnit,
} from "../types";
import { createExercise } from "../exerciseCatalog";
import { formatTrainingDate } from "../trainingDate";
import {
  formatTrainingText,
  normalizeName,
  parseTrainingText,
  toExerciseLogs,
} from "../trainingText";
import {
  ROUTINE_TEMPLATES,
  lastPerformance,
  templateText,
} from "../routineTemplates";
import type { RoutineTemplate } from "../routineTemplates";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Label } from "./ui/label";

const DEBOUNCE_MS = 600;
const PLACEHOLDER =
  "sentadilla 70 6 6 6\nbanca 60x8 65x6 6 @8\ndominadas bw 5 5 5 5 # nota";

interface SetPerformance {
  weight: number;
  reps: number;
}

interface TextDayEditorProps {
  day: FreeTrainingDay;
  freeTrainingDays: FreeTrainingDay[];
  exercises: Record<string, ExerciseDefinition>;
  preferredUnit: WeightUnit;
  onApply: (next: {
    text: string;
    exerciseLogs: FreeTrainingExerciseLog[];
    newExercises: ExerciseDefinition[];
  }) => void;
}

function formatSetsSummary(sets: SetPerformance[], unit: WeightUnit): string {
  const first = sets[0];
  if (first !== undefined && sets.every((set) => set.weight === first.weight)) {
    return `${first.weight} ${unit} × ${sets.map((set) => set.reps).join(", ")}`;
  }
  return sets.map((set) => `${set.weight} ${unit} × ${set.reps}`).join(", ");
}

export function TextDayEditor({
  day,
  freeTrainingDays,
  exercises,
  preferredUnit,
  onApply,
}: TextDayEditorProps) {
  const derivedText = useMemo(
    () => day.text ?? formatTrainingText(day, exercises),
    [day, exercises],
  );
  const [text, setText] = useState(derivedText);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dirtyRef = useRef(false);
  const pendingTextRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const mountTextRef = useRef<string | null>(
    day.text !== undefined && day.text.trim() !== "" && day.exerciseLogs.length === 0
      ? day.text
      : null,
  );
  const parsed = useMemo(() => parseTrainingText(text, exercises), [text, exercises]);

  const applyText = useCallback(
    (source: string) => {
      const working: Record<string, ExerciseDefinition> = { ...exercises };
      const newExercises: ExerciseDefinition[] = [];
      const createdAt = new Date().toISOString();
      const idForNewExercise = (name: string): string => {
        const key = normalizeName(name);
        const existing = Object.values(working).find(
          (exercise) => normalizeName(exercise.name) === key,
        );
        if (existing !== undefined) return existing.id;
        const created = createExercise(name, "accessory", working, createdAt);
        working[created.id] = created;
        newExercises.push(created);
        return created.id;
      };
      const exerciseLogs = toExerciseLogs(
        parseTrainingText(source, exercises),
        idForNewExercise,
      );
      onApply({ text: source, exerciseLogs, newExercises });
    },
    [exercises, onApply],
  );

  const applyRef = useRef(applyText);
  useEffect(() => {
    applyRef.current = applyText;
  }, [applyText]);

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const applyNow = useCallback(
    (source: string) => {
      cancelPending();
      dirtyRef.current = false;
      pendingTextRef.current = null;
      applyRef.current(source);
    },
    [cancelPending],
  );

  // Leaving the app (or an update reloading it) can come before the debounce
  // fires: apply what was typed right away instead of dropping it.
  useEffect(() => {
    function flushPending() {
      const pending = pendingTextRef.current;
      if (!dirtyRef.current || pending === null) return;
      applyNow(pending);
    }
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") flushPending();
    }
    window.addEventListener("pagehide", flushPending);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flushPending);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [applyNow]);

  useEffect(() => {
    if (document.activeElement === textareaRef.current) return;
    cancelPending();
    dirtyRef.current = false;
    pendingTextRef.current = null;
    setText(derivedText);
  }, [derivedText, cancelPending]);

  useEffect(() => {
    const pending = mountTextRef.current;
    if (pending === null) return;
    mountTextRef.current = null;
    applyNow(pending);
  }, [applyNow]);

  function handleTextChange(value: string) {
    setText(value);
    dirtyRef.current = true;
    pendingTextRef.current = value;
    cancelPending();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      pendingTextRef.current = null;
      applyRef.current(value);
    }, DEBOUNCE_MS);
  }

  function handleTemplate(template: RoutineTemplate) {
    const nextText = templateText(template, freeTrainingDays, exercises);
    if (
      text.trim() !== "" &&
      text !== nextText &&
      !window.confirm("¿Reemplazar el texto actual?")
    ) {
      return;
    }
    setText(nextText);
    applyNow(nextText);
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>Registro en texto</Label>
          <div className="flex gap-1.5">
            {ROUTINE_TEMPLATES.map((template) => (
              <Button
                key={template.id}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => handleTemplate(template)}
              >
                {template.label}
              </Button>
            ))}
          </div>
        </div>
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => handleTextChange(event.target.value)}
          onBlur={(event) => {
            if (dirtyRef.current) applyNow(event.target.value);
          }}
          rows={8}
          className="flex w-full resize-none rounded-lg border border-input bg-background px-3 py-2 font-mono text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          placeholder={PLACEHOLDER}
        />
        {parsed.exercises.length > 0 && (
          <div className="space-y-2">
            {parsed.exercises.map((exercise) => {
              const resolvedName =
                exercise.exerciseId === null
                  ? "nuevo"
                  : (exercises[exercise.exerciseId]?.name ?? "nuevo");
              const last =
                exercise.exerciseId === null
                  ? null
                  : lastPerformance(exercise.exerciseId, freeTrainingDays, day.id);
              return (
                <div key={exercise.line} className="space-y-0.5 text-xs">
                  <div className="font-medium">
                    {exercise.name} → {resolvedName} · {exercise.sets.length} series ·{" "}
                    {formatSetsSummary(exercise.sets, preferredUnit)}
                  </div>
                  {last !== null && (
                    <div className="text-muted-foreground">
                      última vez ({formatTrainingDate(last.date)}):{" "}
                      {formatSetsSummary(last.sets, preferredUnit)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {parsed.errors.map((error) => (
          <p key={error.line} className="text-xs text-red-500">
            línea {error.line}: {error.message}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}
