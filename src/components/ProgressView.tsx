import { useState } from "react";
import { addDays, format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { ChevronDown } from "lucide-react";
import type { FreeTrainingDay } from "../types";
import {
  exerciseProgress,
  setsSummary,
  topWeight,
  type ExerciseProgress,
  type ProgressWeek,
} from "../gym/gymProgress";
import { stalledLifts } from "../gym/gymStall";
import { formatWeight } from "../trainingText";
import { cn } from "@/lib/utils";

function weekLabel(monday: string): string {
  const start = parseISO(monday);
  const end = addDays(start, 6);
  return start.getMonth() === end.getMonth()
    ? `${format(start, "d")}–${format(end, "d MMM", { locale: es })}`
    : `${format(start, "d MMM", { locale: es })}–${format(end, "d MMM", { locale: es })}`;
}

/** What the card leads with: the week's top weight, or total reps at body weight. */
function headline(progress: ExerciseProgress, week: ProgressWeek): number {
  return progress.bodyweight
    ? Math.max(...week.sessions.map((session) => session.sets.reduce((sum, set) => sum + set.reps, 0)))
    : topWeight(week);
}

function dayLabel(date: string): string {
  return format(parseISO(date), "EEE d MMM", { locale: es });
}

function unit(progress: ExerciseProgress): string {
  return progress.bodyweight ? "reps" : "kg";
}

/** One line, one series: the week's value, oldest to newest. */
function Sparkline({ weeks }: { weeks: ProgressWeek[] }) {
  const width = 280;
  const height = 56;
  const pad = 6;
  const values = weeks.map((week) => week.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => ({
    x: weeks.length === 1 ? width / 2 : pad + (index * (width - 2 * pad)) / (weeks.length - 1),
    y: max === min ? height / 2 : height - pad - ((value - min) / span) * (height - 2 * pad),
  }));
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-14 w-full text-primary" aria-hidden="true">
      <line x1={0} x2={width} y1={height - 1} y2={height - 1} className="stroke-border" strokeWidth={1} />
      {points.length > 1 && (
        <polyline
          points={points.map((point) => `${point.x},${point.y}`).join(" ")}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      )}
      {points.map((point, index) => (
        <circle key={index} cx={point.x} cy={point.y} r={4} fill="currentColor" className="stroke-card" strokeWidth={2} />
      ))}
    </svg>
  );
}

function ExerciseCard({ progress, stall }: { progress: ExerciseProgress; stall: string | null }) {
  const [open, setOpen] = useState(false);
  const first = progress.weeks[0];
  const last = progress.weeks[progress.weeks.length - 1];
  const now = headline(progress, last);
  const change = last.value - first.value;
  const firstSession = first.sessions[0];
  const lastSession = last.sessions[last.sessions.length - 1];

  return (
    <li className="rounded-xl border bg-card">
      <button type="button" onClick={() => setOpen(!open)} className="w-full space-y-1 p-3 text-left" aria-expanded={open}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-semibold leading-tight">{progress.name}</span>
          <span className="shrink-0 text-lg font-bold tabular-nums">
            {formatWeight(now)} <span className="text-xs font-normal text-muted-foreground">{unit(progress)}</span>
          </span>
        </div>
        <div className="space-y-0.5 text-xs tabular-nums text-muted-foreground">
          {progress.weeks.length > 1 && (
            <div className="flex justify-between gap-2">
              <span>Primera, {dayLabel(firstSession.date)}</span>
              <span>{setsSummary(firstSession.sets)}</span>
            </div>
          )}
          <div className={cn("flex justify-between gap-2", change > 0 && "text-foreground")}>
            <span>Última, {dayLabel(lastSession.date)}</span>
            <span className={cn(change > 0 && "font-semibold")}>{setsSummary(lastSession.sets)}</span>
          </div>
        </div>
        {stall != null && <p className="text-sm font-medium text-rose-400">{stall}</p>}
        <Sparkline weeks={progress.weeks} />
        <div className="flex justify-center">
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} />
        </div>
      </button>
      {open && (
        <table className="w-full border-t text-sm">
          <tbody>
            {[...progress.weeks].reverse().map((week) =>
              [...week.sessions].reverse().map((session, index) => (
                <tr key={session.dayId} className={cn(index === 0 && "border-t first:border-t-0")}>
                  <td className="whitespace-nowrap px-3 py-1.5 align-top text-xs text-muted-foreground">
                    {index === 0 ? weekLabel(week.monday) : ""}
                  </td>
                  <td className="whitespace-nowrap py-1.5 align-top text-xs capitalize text-muted-foreground">
                    {format(parseISO(session.date), "EEE d", { locale: es })}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{setsSummary(session.sets)}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      )}
    </li>
  );
}

export function ProgressView({ freeTrainingDays }: { freeTrainingDays: FreeTrainingDay[] }) {
  const progress = exerciseProgress(freeTrainingDays);
  const stalls = new Map(stalledLifts(freeTrainingDays).map((stall) => [stall.exerciseId, stall.text]));
  if (progress.length === 0) {
    return <p className="text-muted-foreground">Cuando anotes series en un entrenamiento A o B, acá vas a ver cómo sube cada ejercicio semana a semana.</p>;
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        El número es el peso más alto de la última semana (sin peso, el total de reps). La línea junta peso y reps, así
        que una rep más también la sube. Tocá un ejercicio para ver cada sesión.
      </p>
      <ul className="space-y-2">
        {progress.map((item) => (
          <ExerciseCard key={item.exerciseId} progress={item} stall={stalls.get(item.exerciseId) ?? null} />
        ))}
      </ul>
    </div>
  );
}
