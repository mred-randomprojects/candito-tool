# Candito Training Tool: index for agents

React + Vite + TypeScript tracker, published to GitHub Pages at
`https://mred-randomprojects.github.io/candito-tool/`, data in `localStorage`
synced to Firestore (`users/{uid}/data/appData`). User-facing manual: `README.md`.
Recent work: `tail -n 20 bitacora.md`. Shared-origin rules and other gotchas: `CLAUDE.md`.

## Subsystems

| Subsystem | What it does | Where |
|---|---|---|
| A/B gym mode (home screen, tabs Gym · Historial · Cuenta) | Max's current plan: «Nuevo entrenamiento» → A or B → overview → one exercise at a time with today's target, approach sets in kg, rest timer, «Ocupado: alternativa», «Más tarde», «Saltear», «Hacer ahora». | `src/gym/gymPlan.ts` (the plan), `src/gym/gymSession.ts` (progression, actions), `src/components/GymPage.tsx` (screens), routes `/gym`, `/gym/:dayId` |
| History | Two views. «Entrenamientos»: every training (gym and free) by week, numbered from 7 Dec 2026 with its count («Semana 2 · 14 al 20 dic · 3 de 3»), with sets and a delete (the app's undo banner brings it back). «Por ejercicio» (`?vista=ejercicios`): one card per A/B exercise with top weight, first and last session, a line of the weekly best estimated strength (Epley, so a rep more also counts) and, tapped, every session by week. The «Archivo» links at the bottom lead to cycles, program, free training and exercises, which no longer have tabs. | `src/components/HistoryPage.tsx`, `src/components/ProgressView.tsx`, `src/gym/gymProgress.ts` (`exerciseProgress`, `setsSummary`), route `/historial` |
| Candito programs (cycles, archived) | 6-week and linear programs generated from 1RMs. | `programEngine.ts`, `linearProgram.ts`, `components/WorkoutView.tsx`, `ActiveWorkout.tsx` |
| Free training | Days logged as text or set by set. | `components/FreeTrainingPage.tsx`, `trainingText.ts`, `routineTemplates.ts` (October Mon/Wed/Fri templates, superseded by the A/B mode) |
| Storage and sync | localStorage keys, cloud merge, deletions, safety copy. | `storage.ts`, `useCloudSync.ts`, `mergeAppData.ts`, `cloudPayload.ts`, `firestore.rules` |
| Claude's connector | Local MCP server: `candito_status` (week, next session, history), `candito_save_session` (logs or corrects a training), `candito_trash`. | `cli/mcp.ts` (arguments, protocol), `cli/ops.ts` (what each write changes), `cli/view.ts` (answers), `cli/kit.ts` (shared by every program: arguments, protocol, backup and safe writes; edit it in `../conector`, not here), `src/gym/gymEdit.ts` (`applySessionEdit`), `scripts/mcp.sh` |
| Exercise catalog | Exercise ids and names, maxes. | `exerciseCatalog.ts`, `components/ExerciseLibrary.tsx` |

## A/B gym mode: how it works

- A session is a `FreeTrainingDay` with a `gym` field (`GymSessionLog` in `types.ts`), so it syncs
  and merges like any free-training day; no new top-level `AppData` field, no rules change.
- `gym.queue` is the order still to do (first = current). `gym.slots[slotId]` keeps the choice
  (primary/alternative/custom), the exercise id, the status and the target with its reason.
  `exerciseLogs` are appended in the order exercises were actually done.
- **Days in a row and tired legs** (22 Dec 2026): the overview counts gym days in a row (`gymDaysInARowBefore`) and from
  the third offers the minimum session (`startMinimumSession`: 1 and 2, the rest skipped). «Piernas cargadas o fútbol
  cerca» (`gym.tiredLegs`, `setTiredLegs`) takes a set off leg work and holds its weight; those targets carry `light`
  and `computeTarget` leaves them out of the history, so they never move the progression.
- The step screen shows the last two sessions of the exercise, from A or B (`recentSetsForExercise`).
- `gym.events` (start, alternative, primary, custom, later, now, skip, done, finish, reopen, with times)
  is the record of what was busy and what was reordered: read it to learn which stations
  are usually taken. It lives in Firestore under `freeTrainingDays[].gym.events`.
- Progression (`computeTarget`) reads only earlier **gym** days, never older free-training
  days, so it starts from the plan's start weights. Rules per movement: linear (exercises 1–2),
  reps (+1 rep per set up to target + 2, then +increment), ladder (B pull-ups 5×3 → 5×5),
  fixed. Exercises 1–2 hold their weight when there was gym the day before; a miss after a jump of more
  than one step goes to the skipped step (72,5 → 77,5 failed → 75); two misses drop 10 % only without more reps
  than the time before; the ladder goes on from the reps really done. The original and its alternative keep separate histories (different exercise ids).
- Every decision in a session (set logged or corrected, alternative, later, skip, done, finish) goes through `act` in `GymSessionPage`, which keeps the previous day for the «Deshacer» bar (20 steps, kept until the app closes). Skipped and done exercises also stay in the list with «Hacer ahora», «Volver a la lista», «Corregir». Weight and reps are `NumberField`s: free text committed on blur or Enter, so «72,5» types fine.
- **Another exercise** (choice `custom`, name in `customName`): `movementFor(slot, "custom", name)`
  builds a movement from the slot's primary (same reps, rest and progression; a ladder becomes reps;
  no start weight). Always get a slot's movement with `movementOf(slot, log)`, which reads the name.
  `chooseMovement(..., { moveSets: true })` moves the sets already logged in the slot to the new
  exercise (they were logged under the wrong one); without it they stay where they were.
- **Green or rose:** `setMeetsTarget` / `slotOutcome` compare logged sets with the target's reps
  and weight (a heavier set also counts when its Epley strength reaches the target's: 9×15 meets 8×16;
  body-weight targets compare reps only); the sets, the session map (`SessionMap`, top of the step screen), the lists and the
  summary go rose (`UNDER` in `GymPage.tsx`) when short of it. Never amber or yellow for that:
  the app's primary yellow means pending and actions, and Max mixed them up (9 Dec 2026).
- **Machine setup:** `ExerciseDefinition.setup` (seat, pins), edited on the step screen («Ajuste de la máquina»)
  through `onSetExerciseSetup` → `handleSetExerciseSetup` in `App.tsx`; it belongs to the exercise, so it
  shows every session until changed.
- **Reps progression top:** `topReps` on a movement (laterals: 12 → 15, then +1 kg); default goal + 2.
- **Notes:** per session `gym.note`, per exercise `gym.slots[id].note`, per set `SetLog.notes`
  (`setSlotNote`, `setSessionNote`, `setSetNote`; the set index counts complete sets only).
  Max writes them for Claude to analyze: the nightly Diary task reads them.
  The step screen shows the notes of the last session of that exercise (`lastNotesForExercise`), so a
  machine's pin setting written once is there next time.
- **Order:** the summary lists slots by when each was first closed (`slotsInDoneOrder`, from
  `gym.events`), not plan order.
- **«Otro ejercicio» is a short list, never the catalog:** the plan's primary and alternative,
  every name typed there before (`pastChoicesForSlot`), and the slot's `similar` list in
  `gymPlan.ts` (same movement and muscles: a press never offers a pull). Any other name sits
  behind «Otro distinto…», on purpose (Max, 10 Dec 2026: the catalog popping up was the problem).
- **Deleting never loses data** (10 Dec 2026: one tap on the «Seguir» card's trash deleted the A
  of 7 Dec; only Firestore's one-hour version history had it, and it was put back as
  `23351fff-…~r1`). Every delete goes through `handleDeleteFreeTrainingDay` in `App.tsx`:
  a day with logged sets asks first (`window.confirm`), and its tombstone keeps the whole day
  in `day` for 30 days (`trash.ts`); History → «Papelera» brings it back as `<id>~rN`, the
  backup-restore rule, since a tombstone re-deletes its old id on every sync. The «Seguir»
  card only offers today's unfinished session (`openGymDay(days, today)`) and only shows a
  trash for an empty start. A past session reopened to correct it is finished again when its
  screen closes. Firestore here keeps versions for one hour only (no point-in-time recovery):
  `get_document` with `readTime` within that hour is the last resort.
- **Locked unless today**, like NutriApp: a training from another day opens as a read-only
  summary; the lock next to the title or the E key opens it (`LockContext`, in memory per
  screen). Today's is open.
- **Rest timer** (`gym/restTimer.ts`, key `candito-rest`): outside the screens and in localStorage, so it
  survives changing tabs and iPhone closing the app. Always start it from the tap (`startRest`), stop it with `stopRest`.
- **Beep at the end of each rest** (`gym/restBeep.ts`): three 880 Hz beeps on the Web Audio clock, scheduled again
  from the wall clock whenever iPhone interrupts the audio (call, Siri, lock). Audio session type «ambient», set by the
  first script in `index.html`, not at the first rest (22 Dec 2026: opening the app stopped ElevenReader): music or
  podcasts keep playing at their own volume and the beep sounds over them; silent mode mutes it. The AudioContext is
  open only while a beep is pending. Nothing plays with the phone locked or another app in front.
- **Closed by iPhone mid-session:** `gym/openSession.ts` (key `candito-open-session`) reopens the app on today's
  unfinished session if it was on screen. Undo steps are kept in memory only (`leftSession` in `GymPage.tsx`).
- **Text being typed** is saved after 0.8 s, on leaving the field and when the app is hidden (`useFlushOnHide`).
- **Big miss:** on a linear movement, 2 or more reps short in the best set lowers the next target
  to the weight Epley says gives the goal reps (militar 40×4 → 37,5); a smaller miss keeps it.
- **Light week** (`gym/lightWeek.ts`, 23 Dec 2026): 4 weeks in a row (Monday to Sunday) with `WEEKLY_TARGET` sessions earn a light
  one; a week below, or a light week, sets the count to zero; the week in progress never breaks it. Everything is worked out from the
  sessions (`planWeeks`, week 1 = `PLAN_START`), nothing extra is stored but `gym.lightWeek` on each session of that week (true; false =
  turned down, and then the week counts as the first of the next 4). 3-set exercises do 2, all keep last time's weight and
  reps, and the targets carry `light`, so progression, marks and stalls skip them. The switch is on the overview. Light weeks for
  travel or illness are not in the app: 2 sets logged against a 3-set target still count as a miss for `computeTarget`.
- **Stalled lifts** (`gym/gymStall.ts`, 23 Dec 2026): read-only, never touches targets. Squat, bench, hip thrust, military press.
  Mark = best weight × average reps over the planned sets (Epley); a short session = no new mark and under what was asked.
  Stalled = 2 short sessions in the climb after a drop, or 4 with no drop. A new mark clears it. Not counted: gym the day
  before, light target, minimum session, fewer sets that came out (deload), first week after a 10-day break (which also restarts the
  count). Shown on Gym home (`StallNotice`; from 2 lifts, «revisar el esquema con Claude») and in History → «Por ejercicio».
  `progressionInsights.ts` is not shared: it reads missed sets of Candito program weeks and has no marks or exemptions.
  With gym three days in a row every week almost nothing counts, so it hardly ever warns.
- **Screen stays on** during a session (`useWakeLock`, Screen Wake Lock API; iPhone home-screen
  apps need iOS 18.4+). `navigator.vibrate` does nothing on iPhone: the timer's end only shows.
- Exercises are matched to the catalog by normalized name (`resolveMovementExercise`), and
  created when missing.
- The plan mirrors Max's Diary `Personal/Training/plan-gym.md` section 5: change both
  together and bump `GYM_PLAN_VERSION`.

## Claude's connector

- `applySessionEdit` only chains the actions of `gymSession.ts`: a new rule for the screens reaches Claude by itself. A new
  action for the screens needs its field in `SessionEdit` and in `cli/mcp.ts`.
- One write: the whole document backed up to `~/.candito/backups/`, only the changed fields sent, the update time as a
  precondition (the app saved in between: starts over from a fresh read), the other days sent back untouched, the answer compared.
- `FreeTrainingDay.edited` marks an outside edit with the version it was made on. In a merge it never beats a version it did
  not know, so a set logged on the phone without signal stays (`missedByEdit` in `mergeAppData.ts`) and Claude's edit is the one lost.
- `scripts/mcp.sh call candito_status '{}'` makes one call from a terminal. It needs `.env.connector` (not in git: `CANDITO_DOC=users/<uid>/data/appData`).
- Trying it without touching Max's log: `CANDITO_DOC` set to another `users/<test>/data/appData` seeded with a backup, and
  `HOME` to a temporary folder (plus `CLOUDSDK_CONFIG=~/.config/gcloud`); delete the document afterwards.
- One correction, one call: `fix_sets` (single sets), `sets` (all), `add_sets`, `skip_rest`.
- Not covered: cycles, free training as text, maxes, body weight, machine setup (exercises carry no time, so a merge could undo it).

## Commands

- `npm run check`: typecheck, lint, tests. A quick typecheck is `npx tsc --noEmit -p tsconfig.app.json` (`-p .` checks nothing: the root tsconfig only has references). `npm run dev`: dev server (base `/candito-tool/`).
- Deploy: push to `main` (`.github/workflows/deploy.yml`), or `./deploy.sh` to check, push and follow it.
- Looking at screens without signing in: the app needs Google sign-in; build a throwaway
  harness page that renders `GymHome`/`GymSessionPage` with in-memory state, serve the
  build with `python3 -m http.server` (the sandbox blocks `vite` dev from `~/Documents`),
  and delete it after.

## Gotchas

- **iPhone home-screen app:** the page is drawn under the clock and Dynamic Island. `body` pads
  `env(safe-area-inset-top)`, `min-h-dvh` already subtracts it (`tailwind.config.js`), and anything stuck or fixed at the
  top uses `top-[env(safe-area-inset-top)]`, never `top-0`. To check without a phone: headless Chromium with CDP
  `Emulation.setSafeAreaInsetsOverride`, `candito-signed-in` in localStorage and `navigator.onLine` false opens the
  real app with no sign-in. Buttons are 44 px tall at least (`min-h-11`).
- `useEffect(() => window.scrollTo(0, 0))` crashed the screen in the preview browser
  ("n is not a function"): give effects a block body so they never return a value.
