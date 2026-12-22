# Candito Training Tool

What this is and how to run it: `README.md`. Index of subsystems: @AGENTS.md. This file is for what is easy to get wrong.

## Shared browser origin

<!-- mred-randomprojects:shared-origin v1. This block is identical in every repo published under mred-randomprojects.github.io: change them all together. -->

Everything published under this GitHub account is served from
`https://mred-randomprojects.github.io` — the root site at `/` and each repo at
`/<repo>/`. A browser's *origin* is scheme and host, with no path, so all of
them (fulbito, execute, nutriapp, cuentas, dineros, candito-tool,
terrateniente, moonfall and the rest) run on **one origin**, and everything the
browser scopes by origin is a single pool they all share:

- **`localStorage` and `sessionStorage` are one namespace.** Prefix every key
  with this app's name and never use a generic one (`settings`, `data`,
  `history`): any other app can read it, overwrite it or delete it. Never call
  `localStorage.clear()` — it wipes every app's data, not only this one's.
- **So is the quota.** `localStorage` gets about 5 MB per *origin*, not per
  app. One app keeping photos as data URLs can make another app's save throw
  `QuotaExceededError`, and the bytes that filled it may not be this app's.
- **IndexedDB and Cache Storage are shared too.** Name databases and caches
  after the app, and when a service worker clears old caches it must delete
  only its own: `caches.keys()` returns every app's.
- **A service worker must be scoped to its app's own path** (`/<repo>/`). One
  registered at `/` controls every app that has not registered a more
  specific one.
- **Firebase sessions from every app sit side by side.** The Auth SDK keeps
  them all in one IndexedDB database, `firebaseLocalStorageDb`, one record per
  Firebase app, keyed `firebase:authUser:<apiKey>:[DEFAULT]`. Several sessions
  with different uids for the same Google account in there are several
  *apps*, not one account whose uid changed — fulbito's debugging went down
  exactly that wrong path in October 2026.
- **There is no isolation between the apps.** Any script in any of them can
  read every other app's storage and Firebase sessions. That is fine while all
  of the code is the owner's; it also means a bug or a compromised dependency
  in one app reaches all of them. An app that ever needs isolation needs an
  origin of its own (a custom domain), and moving it strands every user's
  local data — a data migration, not a tidy-up.

<!-- /mred-randomprojects:shared-origin -->

**In this repo:** Served at `/candito-tool/`. localStorage: `candito-cycle`, `candito-deleted-entities`, `candito-exercise-maxes`, `candito-exercises`, `candito-free-training-days`, `candito-history`, `candito-profile`, `candito-signed-in`, `candito-rest` (the rest timer, this device only), `candito-open-session` (the gym session on screen, to reopen on it), plus `candito-corrupt-recovery:<key>` (the raw value of a key the first time it failed to load, never replaced) and `candito-corrupt-recovery:<key>:<ISO time>` (each later, different failure of that key; the newest 3 are kept) and `candito-safety-copy` (this device's data from just before a cloud merge removed something from it; one copy, which a later loss adds to, kept until restored or dismissed from the banner). sessionStorage: none. IndexedDB: none of its own (Firestore runs without a persistent cache). Cache Storage: the Workbox precache `workbox-precache-v2-…/candito-tool/`; service worker `/candito-tool/sw.js` scoped to `/candito-tool/`. Cookies: none. Uses Firebase, so its session is one of the records in `firebaseLocalStorageDb`.

## Free training: text is the source of truth

A `FreeTrainingDay` can carry `text` (see `trainingText.ts` for the grammar). When it is
present, `exerciseLogs` is derived from it by `TextDayEditor`; every structured edit in
`FreeTrainingDayPage` must set `text: undefined` or the two drift apart. Templates for the
Mon/Wed/Fri routine live in `routineTemplates.ts`; "last time" weights come from the
latest day that logged the same exercise id.
