# Candito Training Tool

A workout tracker for [Jonnie Candito's free programs](http://canditotraininghq.com/free-programs/). Enter your 1RM for bench, squat, and deadlift and the app generates your full training cycle with calculated weights and rep schemes.

Supported programs:

- **6-Week Strength Program** — the fixed six-week cycle with accessory selection
- **Linear Program** — open-ended weekly progression with Control, Power, Hypertrophy, and 3-Day variants; add weeks as you go

## A/B gym mode (home screen)

The app opens on **Gym**: tap **A** or **B** (the one that's next is highlighted), read the overview, tap **Empezar**. Then it shows one exercise at a time: where it is (upstairs or downstairs), today's target and why, approach sets in kg, a rest timer after each set, and buttons for when the station is busy: **Ocupado: alternativa**, **Otro ejercicio** (a short list of exercises that do the same job: the plan's, what you did there before and similar ones; any other behind «Otro distinto…»; if sets were already logged, it asks whether they belong to the new one), **Más tarde**, **Saltear**. The last two times you did the exercise, in A or B, are on its screen. The app holds the weight of exercises 1 and 2 if you also trained the day before, offers a minimum session from the third day in a row, and has a **Piernas cargadas o fútbol cerca** switch before starting: one leg set less, no more weight, and the next session is not affected. A map at the top shows every exercise: done (green, or rose if short of the target), half done, skipped, left; tap one to do it now. The screen stays on during the session and a beep sounds when a rest ends. A training from another day opens locked: tap the lock next to its title (or press E) to change it. **Hacer ahora** in the list below changes the order on the spot. Every change is recorded with its time, and every decision can be undone from the **Deshacer** bar; skipped and finished exercises stay in the list to bring back or correct. Weight and reps can be typed by hand (72,5). Notes go on the exercise, on each set (tap it) and on the whole session (summary); the summary lists exercises in the order you did them. **Historial** lists every training by week. Deleting one with sets asks first, and it stays 30 days in **Papelera** at the bottom of Historial, with **Recuperar**; the old cycles, program, free training and exercises live under **Archivo** at its bottom. When squat, bench press, hip thrust or military press stops beating its best after the weight was lowered and built back up, a line says so on the Gym screen and in Historial → Por ejercicio; with two or more, it says it is time to review the scheme. It only warns: targets do not change. Four weeks in a row with 3 sessions or more earn a light week: the same sessions and weights with 2 sets instead of 3 and nothing going up. The Gym screen says how many weeks are left, and **Semana liviana** on the overview turns it off to train as usual. Developer notes: `AGENTS.md`.

## Features

- Generates all programming from your 1RM inputs
- Tracks workout completion, actual reps, weight used, and perceived difficulty per set
- Shows last week's numbers while logging linear-program workouts
- Reschedulable workout dates (per-day overrides, synced across devices)
- Persists cycle data in localStorage and syncs via Firebase
- Mobile-friendly UI

## Stack

React · TypeScript · Vite · Tailwind CSS · Radix UI

## Development

```bash
npm install
npm run dev
```

## Deploying

The deploy script runs `npm run check` (typecheck, lint, tests) and the build locally, pushes `main` (it refuses to run from any other branch, and never overwrites commits pushed from elsewhere), then watches the GitHub Actions workflow and sends a macOS notification when it finishes.

### Prerequisites

[GitHub CLI (`gh`)](https://cli.github.com/) must be installed and authenticated:

```bash
brew install gh
gh auth login
```

### Usage

```bash
./deploy.sh
```

## Asking Claude

A local connector lets Claude Code read the gym log and write to it, with the app's own rules:

```bash
claude mcp add --scope user candito -- "$PWD/scripts/mcp.sh"
```

It signs in with this computer's `gcloud` login and needs `.env.connector` with `CANDITO_DOC=users/<uid>/data/appData`.
Then: «¿qué me toca hoy en el gym?», «hice 3 de 8 con 62,5 en banca», «la segunda serie de sentadilla fue de 7».
Every write is backed up first in `~/.candito/backups/`.
