import type { ExerciseCategory, GymChoice, GymLetter } from "../types";

/**
 * The A/B gym plan. Source of truth for the plan itself: Max's Diary,
 * Personal/Training/plan-gym.md (section 5). Change both together, and bump
 * GYM_PLAN_VERSION so old sessions still say which plan they followed.
 */
export const GYM_PLAN_VERSION = "2026-12-23";

export const WEEKLY_TARGET = 3;

/** Monday of week 1 of the plan. */
export const PLAN_START = "2026-12-07";

/** Weeks in a row at WEEKLY_TARGET or more that earn a light week. */
export const WEEKS_FOR_LIGHT = 4;

export type Floor = "abajo" | "arriba";

/**
 * - linear: exercises 1 and 2. Full target last time → +increment (same
 *   weight if there was gym yesterday); missed → same weight, or one increment
 *   over the last weight that came out when the jump was bigger than that;
 *   missed twice in a row at the same weight → −10 %.
 * - reps: one more rep per set than last time, up to target + 2; then
 *   +increment and back to the target.
 * - ladder: pull-ups in B. 5×3, +1 rep in one set per session up to 5×5,
 *   then +increment and back to 5×3.
 * - fixed: same target every time.
 */
export type Progression = "linear" | "reps" | "ladder" | "fixed";

export interface GymMovement {
  /** Name in the exercise catalog (matched by normalized name). */
  name: string;
  /** What the screen says. */
  label: string;
  category: ExerciseCategory;
  /** Leg work the category does not say (Copenhagen is an accessory). "lower" always counts. */
  legs?: boolean;
  floor: Floor;
  reps: number[];
  /** "por pierna", "por lado", "por mano"… */
  repsNote?: string;
  /** Weight note shown next to the kg ("por mano"). */
  weightNote?: string;
  restSeconds: number;
  /** null: no known start weight, the lifter picks it the first time. */
  startWeight: number | null;
  increment: number;
  progression: Progression;
  /** "reps" progression: the reps per set where the weight goes up. Default: the goal + 2. */
  topReps?: number;
  /** Barbell lift: show approach sets in kg. */
  barbell?: boolean;
  cue?: string;
}

export interface GymSlot {
  id: string;
  primary: GymMovement;
  alternative: GymMovement | null;
  /** What to do when the station is busy and there is no alternative. */
  ifBusy?: string;
  /**
   * Other exercises that do the same job (same movement and muscles), offered
   * first in «Otro ejercicio» so the whole catalog is not in the way. A press
   * is never replaced by a pull: the list stays inside the movement.
   */
  similar: string[];
}

export interface GymSessionPlan {
  letter: GymLetter;
  title: string;
  slots: GymSlot[];
}

/**
 * Max's gym has dumbbells 1 kg apart at least up to 10 (he used 9 kg on
 * 16 Dec 2026; whether there is an 11 is not known yet). They are only upstairs.
 */
const DUMBBELL_STEP = 1;

export const GYM_PLANS: Record<GymLetter, GymSessionPlan> = {
  A: {
    letter: "A",
    title: "Sentadilla",
    slots: [
      {
        id: "A1",
        similar: ["Sentadilla en Smith", "Prensa de piernas", "Sentadilla hack en máquina", "Sentadilla goblet"],
        primary: {
          name: "Sentadilla",
          label: "Sentadilla",
          category: "lower",
          floor: "abajo",
          reps: [6, 6, 6],
          restSeconds: 180,
          startWeight: 70,
          increment: 2.5,
          progression: "linear",
          barbell: true,
          cue: "Si hay otra barra en el rack, sacala antes de empezar.",
        },
        alternative: null,
        ifBusy: "Tocá «Más tarde» y seguí con lo que esté libre.",
      },
      {
        id: "A2",
        similar: ["Press inclinado con barra", "Press plano con mancuernas", "Press inclinado con mancuernas", "Press banca en Smith", "Fondos en paralelas"],
        primary: {
          name: "Press banca",
          label: "Press banca (banco de press)",
          category: "upper",
          floor: "abajo",
          reps: [8, 8, 8],
          restSeconds: 180,
          startWeight: 60,
          increment: 2.5,
          progression: "linear",
          barbell: true,
          cue: "Sin topes: la última rep nunca dudosa.",
        },
        alternative: {
          name: "Press de pecho en máquina",
          label: "Press de pecho en máquina",
          category: "upper",
          floor: "arriba",
          reps: [8, 8, 8],
          restSeconds: 180,
          startWeight: null,
          increment: 5,
          progression: "linear",
        },
      },
      {
        id: "A3",
        similar: ["Peso muerto rumano con mancuernas", "Curl femoral sentado", "Curl nórdico"],
        primary: {
          name: "Curl femoral",
          label: "Curl femoral en máquina",
          category: "lower",
          floor: "abajo",
          reps: [10, 10, 10],
          restSeconds: 120,
          startWeight: 30,
          increment: 5,
          progression: "reps",
        },
        alternative: {
          name: "Hiperextensiones",
          label: "Hiperextensiones",
          category: "lower",
          floor: "arriba",
          reps: [10, 10, 10],
          restSeconds: 120,
          startWeight: 0,
          increment: 5,
          progression: "reps",
        },
      },
      {
        id: "A4",
        similar: ["Remo con mancuerna a un brazo", "Remo en polea baja", "Remo con barra", "Remo invertido en el rack"],
        primary: {
          name: "Remo con pecho apoyado",
          label: "Remo con pecho apoyado (máquina nueva)",
          category: "upper",
          floor: "arriba",
          reps: [10, 10, 10],
          restSeconds: 120,
          startWeight: 40,
          increment: 5,
          progression: "reps",
        },
        alternative: {
          name: "Remo en la otra máquina",
          label: "Remo en la otra máquina",
          category: "upper",
          floor: "arriba",
          reps: [10, 10, 10],
          restSeconds: 120,
          startWeight: null,
          increment: 5,
          progression: "reps",
        },
      },
      {
        id: "A5",
        similar: ["Jalón al pecho en polea", "Dominadas asistidas en máquina", "Dominadas con agarre supino"],
        primary: {
          name: "Dominadas",
          label: "Dominadas",
          category: "upper",
          floor: "arriba",
          reps: [3, 3, 3, 3, 3],
          restSeconds: 90,
          startWeight: 0,
          increment: 0,
          progression: "fixed",
          cue: "Tranquilas, lejos del fallo: acá no se sube a propósito, las que progresan son las de B. Sirve la barra de un rack de sentadilla, abajo.",
        },
        alternative: null,
        ifBusy: "Zona llena: la barra de un rack de sentadilla, abajo. Si no hay, se saltea.",
      },
      {
        id: "A6",
        similar: ["Elevaciones laterales en polea", "Elevaciones laterales en máquina"],
        primary: {
          name: "Elevaciones laterales",
          label: "Elevaciones laterales",
          category: "accessory",
          floor: "arriba",
          reps: [12, 12, 12],
          topReps: 15,
          weightNote: "por mano",
          restSeconds: 90,
          startWeight: null,
          increment: DUMBBELL_STEP,
          progression: "reps",
        },
        alternative: null,
        ifBusy: "Siempre hay lugar: agarrá otro par de mancuernas.",
      },
    ],
  },
  B: {
    letter: "B",
    title: "Hip thrust",
    slots: [
      {
        id: "B1",
        similar: ["Hip thrust en Smith", "Hip thrust en máquina", "Peso muerto rumano con barra"],
        primary: {
          name: "Hip thrust",
          label: "Hip thrust, espalda en el banco",
          category: "lower",
          floor: "abajo",
          reps: [8, 8, 8],
          restSeconds: 180,
          startWeight: 95,
          increment: 5,
          progression: "linear",
          barbell: true,
          cue: "El banco contra una pared o un rack, que no se corra. Si no hay dónde, «Ocupado» → en el piso.",
        },
        alternative: {
          name: "Puente de glúteos con barra",
          label: "Puente de glúteos con barra (hip thrust con la espalda en el piso)",
          category: "lower",
          floor: "abajo",
          reps: [8, 8, 8],
          restSeconds: 180,
          startWeight: null,
          increment: 5,
          progression: "linear",
          barbell: true,
        },
      },
      {
        id: "B2",
        similar: ["Press de hombros con mancuernas, sentado", "Press militar en Smith", "Landmine press"],
        primary: {
          name: "Press militar",
          label: "Press militar con barra, de pie",
          category: "upper",
          floor: "abajo",
          reps: [6, 6, 6],
          restSeconds: 180,
          startWeight: 42.5,
          increment: 2.5,
          progression: "linear",
          barbell: true,
          cue: "Si hay otra barra en el rack, sacala. Sacá la barra y alejate dos pasos de los parantes antes de empujar. Cuello neutro, exhalá en cada rep.",
        },
        alternative: {
          name: "Press de hombros en máquina",
          label: "Press de hombros en máquina",
          category: "upper",
          floor: "arriba",
          reps: [6, 6, 6],
          restSeconds: 180,
          startWeight: null,
          increment: 5,
          progression: "linear",
        },
      },
      {
        id: "B3",
        similar: ["Aducción en polea baja", "Sentadilla cosaca"],
        primary: {
          name: "Copenhague",
          label: "Plancha Copenhague, palanca corta",
          category: "accessory",
          legs: true,
          floor: "abajo",
          reps: [8, 8],
          repsNote: "por lado",
          restSeconds: 90,
          startWeight: 0,
          increment: 0,
          progression: "reps",
        },
        alternative: {
          name: "Aductores en máquina",
          label: "Máquina de aductores",
          category: "accessory",
          legs: true,
          floor: "abajo",
          reps: [12, 12, 12],
          restSeconds: 90,
          startWeight: null,
          increment: 5,
          progression: "reps",
        },
      },
      {
        id: "B4",
        similar: ["Subida al cajón con mancuernas", "Zancada caminando con mancuernas", "Sentadilla búlgara en Smith"],
        primary: {
          name: "Sentadilla búlgara",
          label: "Sentadilla búlgara",
          category: "lower",
          floor: "arriba",
          reps: [8, 8, 8],
          repsNote: "por pierna",
          weightNote: "por mano",
          restSeconds: 120,
          startWeight: 5,
          increment: DUMBBELL_STEP,
          progression: "reps",
        },
        alternative: {
          name: "Zancada atrás",
          label: "Zancada atrás con mancuernas",
          category: "lower",
          floor: "arriba",
          reps: [8, 8, 8],
          repsNote: "por pierna",
          weightNote: "por mano",
          restSeconds: 120,
          startWeight: null,
          increment: DUMBBELL_STEP,
          progression: "reps",
        },
      },
      {
        id: "B5",
        similar: ["Jalón al pecho en polea", "Dominadas asistidas en máquina", "Dominadas con agarre supino"],
        primary: {
          name: "Dominadas",
          label: "Dominadas",
          category: "upper",
          floor: "arriba",
          reps: [3, 3, 3, 3, 3],
          restSeconds: 120,
          startWeight: 0,
          increment: 2.5,
          progression: "ladder",
          cue: "Cada sesión B, +1 rep en una serie hasta 5×5; ahí +2,5 kg y vuelta a 5×3.",
        },
        alternative: null,
        ifBusy: "Probá la barra de un rack de sentadilla, abajo. Si no, «Más tarde», hacé el curl y volvé; si sigue llena, se saltea.",
      },
      {
        id: "B6",
        similar: ["Curl en polea", "Curl martillo con mancuernas"],
        primary: {
          name: "Curl mancuernas",
          label: "Curl con mancuernas",
          category: "accessory",
          floor: "arriba",
          reps: [10, 10, 10],
          weightNote: "por mano",
          restSeconds: 90,
          startWeight: 10,
          increment: DUMBBELL_STEP,
          progression: "reps",
        },
        alternative: {
          name: "Curl con barra",
          label: "Curl con barra",
          category: "accessory",
          floor: "arriba",
          reps: [10, 10, 10],
          restSeconds: 90,
          startWeight: null,
          increment: 2.5,
          progression: "reps",
        },
      },
    ],
  },
};

export const WARM_UP_TEXT =
  "Cuello: mentón atrás 10×3 s; empuje suave con la mano adelante, atrás y a cada costado, 10 s. Tibialis contra la pared 2×20. Aductores antes del ejercicio 1: 10 balanceos de pierna al costado y 5 sentadillas cosacas cortas por lado, sin dolor.";

export const SESSION_RULES = [
  "Sesión mínima: calentamiento + 1 y 2. Cuenta.",
  "Ninguna rep es una pelea: si sale muy lenta o fea, cortá.",
  "Cabeza neutra bajo carga. Mareo → cortá la serie y sentate.",
  "Rack con dos barras: sacá la que no usás antes de empezar.",
];

export function slotById(letter: GymLetter, slotId: string): GymSlot | null {
  return GYM_PLANS[letter].slots.find((slot) => slot.id === slotId) ?? null;
}

export function movementFor(
  slot: GymSlot,
  choice: GymChoice,
  customName?: string,
): GymMovement {
  if (choice === "custom" && customName != null && customName.trim() !== "") {
    // Anything the lifter picked instead: same goal and rest as the slot, weight picked the first time.
    return {
      ...slot.primary,
      name: customName.trim(),
      label: customName.trim(),
      startWeight: null,
      barbell: false,
      cue: undefined,
      weightNote: undefined,
      progression: slot.primary.progression === "ladder" ? "reps" : slot.primary.progression,
    };
  }
  return choice === "alternative" && slot.alternative != null
    ? slot.alternative
    : slot.primary;
}

/** The movement a slot is using right now. */
export function movementOf(slot: GymSlot, log: { choice: GymChoice; customName?: string }): GymMovement {
  return movementFor(slot, log.choice, log.customName);
}

export function otherLetter(letter: GymLetter): GymLetter {
  return letter === "A" ? "B" : "A";
}
