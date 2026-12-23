import { addDays, format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { ChevronRight, RotateCcw, Trash2 } from "lucide-react";
import type { ExerciseDefinition, FreeTrainingDay } from "../types";
import { GYM_PLANS, WEEKLY_TARGET } from "../gym/gymPlan";
import { gymLogOf, loggedSetCount } from "../gym/gymSession";
import { mondayOf, planWeeks } from "../gym/lightWeek";
import { localDateString } from "../trainingDate";
import { setsSummary } from "../gym/gymProgress";
import { useSearchParams } from "react-router-dom";
import { ProgressView } from "./ProgressView";
import { cn } from "@/lib/utils";
import { TRASH_DAYS, type TrashedDay } from "../trash";

interface HistoryPageProps {
  freeTrainingDays: FreeTrainingDay[];
  exercises: Record<string, ExerciseDefinition>;
  onOpen: (day: FreeTrainingDay) => void;
  onDelete: (dayId: string) => void;
  /** Deleted trainings that still carry their data (trash.ts). */
  trash: TrashedDay[];
  onRestore: (trashed: TrashedDay) => void;
  onArchive: (path: string) => void;
}

const ARCHIVE = [
  { path: "/history", label: "Ciclos de Candito" },
  { path: "/overview", label: "Programa del ciclo" },
  { path: "/free-training", label: "Entrenamiento libre" },
  { path: "/exercises", label: "Ejercicios y máximos" },
];

function shown(day: FreeTrainingDay): boolean {
  const gym = gymLogOf(day);
  return loggedSetCount(day) > 0 || (gym != null && gym.startedAt != null);
}

function weekTitle(monday: string): string {
  const start = parseISO(monday);
  const end = addDays(start, 6);
  const sameMonth = start.getMonth() === end.getMonth();
  return `${format(start, sameMonth ? "d" : "d MMM", { locale: es })} al ${format(end, "d MMM", { locale: es })}`;
}

function exerciseLines(day: FreeTrainingDay, exercises: Record<string, ExerciseDefinition>) {
  return day.exerciseLogs.flatMap((log) => {
    const sets = log.setLogs.flatMap((set) =>
      set.actualReps != null ? [{ weight: set.actualWeight ?? 0, reps: set.actualReps }] : [],
    );
    if (sets.length === 0) return [];
    return [{ id: log.exerciseId, name: exercises[log.exerciseId]?.name ?? log.exerciseId, text: setsSummary(sets) }];
  });
}

export function HistoryPage({ freeTrainingDays, exercises, onOpen, onDelete, trash, onRestore, onArchive }: HistoryPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get("vista") === "ejercicios" ? "ejercicios" : "entrenamientos";
  const days = freeTrainingDays
    .filter(shown)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  // Every week of the plan, also the empty ones (they set the count back), and the earlier ones with trainings.
  const plan = days.length === 0 ? [] : planWeeks(freeTrainingDays, localDateString());
  const mondays = new Set([...plan.map((week) => week.monday), ...days.map((day) => mondayOf(day.date))]);
  const weeks = [...mondays].sort((a, b) => b.localeCompare(a)).map((monday) => ({
    monday,
    days: days.filter((day) => mondayOf(day.date) === monday),
    plan: plan.find((week) => week.monday === monday),
  }));

  return (
    <div className="mx-auto max-w-lg space-y-6 px-4 pb-28 pt-6">
      <h1 className="text-2xl font-bold">Historial</h1>

      <div className="grid grid-cols-2 rounded-lg bg-muted p-1 text-sm font-medium">
        {(["entrenamientos", "ejercicios"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setSearchParams(option === "ejercicios" ? { vista: option } : {}, { replace: true })}
            className={cn("rounded-md py-1.5", view === option ? "bg-background shadow-sm" : "text-muted-foreground")}
          >
            {option === "entrenamientos" ? "Entrenamientos" : "Por ejercicio"}
          </button>
        ))}
      </div>

      {view === "ejercicios" && <ProgressView freeTrainingDays={freeTrainingDays} />}

      {view === "entrenamientos" && weeks.length === 0 && (
        <p className="text-muted-foreground">Todavía no hay entrenamientos anotados.</p>
      )}

      {view === "entrenamientos" && weeks.map((week) => {
        const gymCount = week.days.filter((day) => gymLogOf(day) != null && loggedSetCount(day) > 0).length;
        return (
          <section key={week.monday} className="space-y-2">
            <div className="flex items-baseline justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                {week.plan != null
                  ? `Semana ${week.plan.number} · ${weekTitle(week.monday)}${week.plan.light ? " · liviana" : ""}`
                  : `Semana del ${weekTitle(week.monday)}`}
              </h2>
              <span
                className={cn(
                  "text-sm font-semibold",
                  gymCount >= WEEKLY_TARGET ? "text-green-500" : "text-muted-foreground",
                )}
              >
                {gymCount} de {WEEKLY_TARGET}
              </span>
            </div>
            <ul className="space-y-2">
              {week.days.map((day) => {
                const gym = gymLogOf(day);
                const lines = exerciseLines(day, exercises);
                const alternatives = gym == null ? 0 : Object.values(gym.slots).filter((slot) => slot.choice !== "primary").length;
                return (
                  <li key={day.id} className="flex overflow-hidden rounded-xl border bg-card">
                    <button type="button" onClick={() => onOpen(day)} className="flex flex-1 gap-3 p-3 text-left">
                      <span
                        className={cn(
                          "flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-xl font-bold",
                          gym != null ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                        )}
                      >
                        {gym?.letter ?? "L"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold">
                            {gym != null ? GYM_PLANS[gym.letter].title : "Entrenamiento libre"}
                          </span>
                          <span className="shrink-0 text-xs capitalize text-muted-foreground">
                            {format(parseISO(day.date), "EEE d MMM", { locale: es })}
                          </span>
                        </span>
                        {lines.length === 0 ? (
                          <span className="block text-sm text-muted-foreground">Sin series anotadas</span>
                        ) : (
                          <span className="mt-1 block space-y-0.5">
                            {lines.map((line) => (
                              <span key={line.id} className="block text-sm leading-snug">
                                {line.name}{" "}
                                <span className="tabular-nums text-muted-foreground">{line.text}</span>
                              </span>
                            ))}
                          </span>
                        )}
                        {gym?.note != null && (
                          <span className="mt-1 block text-xs italic text-muted-foreground">{gym.note}</span>
                        )}
                        {alternatives > 0 && (
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {alternatives} {alternatives === 1 ? "cambiado" : "cambiados"} por otro ejercicio
                          </span>
                        )}
                      </span>
                      <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                    <button
                      type="button"
                      aria-label="Borrar entrenamiento"
                      onClick={() => onDelete(day.id)}
                      className="border-l px-3 text-muted-foreground"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {trash.length > 0 && (
        <section className="space-y-2 border-t pt-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Papelera</h2>
          <p className="text-xs text-muted-foreground">Lo que borraste en los últimos {TRASH_DAYS} días.</p>
          <ul className="divide-y rounded-xl border">
            {trash.map((entry) => {
              const gym = gymLogOf(entry.day);
              const sets = loggedSetCount(entry.day);
              return (
                <li key={entry.dayId} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span>
                    {gym != null ? `${gym.letter} · ${GYM_PLANS[gym.letter].title}` : "Entrenamiento libre"}
                    <span className="block text-xs text-muted-foreground">
                      {format(parseISO(entry.day.date), "EEE d MMM", { locale: es })} · {sets} series · borrado el{" "}
                      {format(parseISO(entry.deletedAt), "d MMM HH:mm", { locale: es })}
                    </span>
                  </span>
                  <button type="button" onClick={() => onRestore(entry)}
                    className="flex shrink-0 items-center gap-1 text-xs font-medium text-primary">
                    <RotateCcw className="h-3.5 w-3.5" /> Recuperar
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="space-y-2 border-t pt-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Archivo</h2>
        <p className="text-xs text-muted-foreground">Lo de antes del modo A/B: los ciclos de Candito y el entrenamiento libre.</p>
        <ul className="divide-y rounded-xl border">
          {ARCHIVE.map((item) => (
            <li key={item.path}>
              <button type="button" onClick={() => onArchive(item.path)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-sm">
                {item.label}
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
