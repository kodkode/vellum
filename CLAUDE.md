<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

## Architecture

Vellum is a Notion-style personal workspace: React 19 + Vite, BlockNote
editor, Convex backend, wrapped in Electron for macOS, and hosted on Vercel.
Everything is one `pages` table — docs, databases, and rows alike
(`convex/schema.ts`).

### Four build entries

The Vite build has **four HTML entries** (`rollupOptions.input` in
`vite.config.ts`), and confusing them is the most common way to break things:

- **`app.html`** — the workspace (`#root` + `src/main.tsx`). This is the old
  `index.html`; it was renamed, not deleted. Served at `/app` in production
  (Vercel `cleanUrls`), at `/app.html` on the dev server, and loaded directly
  by Electron via `loadFile(dist/app.html)`.
- **`index.html`** — the marketing landing page at `/`. Plain semantic HTML
  plus `src/landing/{landing.css,landing.ts}`; no React, so `/` stays small.
- **`help.html`** — the Help Center at `/help`. Same shape as the landing
  page and *extends* its stylesheet rather than restating it (see below).
- **`legal.html`** — Privacy Policy / Terms of Service / License at
  `/legal` (2026-08-12), hash-routed like the Help Center (`#privacy` /
  `#terms` / `#license`) and reusing its classes so `help.css` styles it;
  `src/legal/legal.ts` is help.ts minus the search box. Linked from every
  footer (landing, help, legal). Content notes: the privacy policy names
  the real processors (Convex EU, OpenRouter, Tavily + its query
  retention, the 90-day web audit log) and the operator-can-read-outside-
  the-Vault boundary — keep those claims in sync with reality when
  features change.

`vite.config.ts`'s dev middleware maps the clean URLs (`/app`, `/help`,
`/legal`) to
their `.html` files, and the PWA plugin's `CANONICAL` map precaches them under
those same clean URLs — a new HTML entry must be added to **both** or it will
404 in dev and break the offline shell in production.

`public/` is copied to `dist/` verbatim and holds the PWA manifest, the
`icons/` set and `favicon.png` (all generated from `build/icon.png` with
`sips`). All three HTML entries reference them **relatively**
(`./favicon.png`), so the same markup resolves under Electron's `file://` as
well as over http.

Consequences to remember:

- **Every Playwright script that drives the workspace must navigate to
  `${BASE}/app.html`**, not the server root — the root is the landing page now.
  `scripts/e2e-landing.mjs` is the one suite that deliberately hits `/`.
- `base: "./"` stays. One `dist/` has to resolve from Electron's `file://`,
  from `/`, from `/app.html` and from `/app`. The only broken case is `/app/`,
  which `trailingSlash: false` in `vercel.json` rules out, and a dev-server
  middleware in `vite.config.ts` mirrors for local work.
- Block anchors need no special handling: `anchorUrl()` builds from
  `origin + pathname`, so it picks up whichever entry is loaded.

### Deployments and env files

Two Convex deployments, both in EU West, in the same `vellum` project:

- **prod `gregarious-schnauzer-219`** — **the system of record.** Serves the
  hosted app at `vellum-gilt.vercel.app` and any packaged Mac app. Ad-hoc CLI
  calls against the real workspace need `--prod`:
  `npx convex run pages:list '{}' --identity '{"subject":"owner|cli"}' --prod`.
- **dev `friendly-jellyfish-107`** — `.env.local` (gitignored), used by
  `npm run dev` / `npm run dev:web`. Since the migration this holds a **frozen
  pre-migration copy**, not live data: safe to experiment in, and edits here
  never reach the real workspace. It is also the rollback target — point
  `.env.production` back at it and rebuild.

A deployment's **region can never be changed**. Production was first
provisioned in US East by `npx convex deploy`; fixing it meant deleting that
deployment and running `npx convex deployment create production --type prod
--region eu --default`. Never pass `--select` to that command — it rewrites
`.env.local`.

`.env.production` is **checked in** (deployment URLs are public, not secrets).
Vite loads `.env` → `.env.local` → `.env.[mode]`, so in build mode
`.env.production` wins: **every `vite build` — `npm run build`, `npm run dist`,
and Vercel — targets prod.** Only the dev server still uses `.env.local`. On
Vercel the build command passes `--cmd-url-env-var-name VITE_CONVEX_URL`, and
a real `VITE_*` process env var overrides the file, so there the deploy key is
the source of truth for which backend the frontend talks to.

Published links are minted from **`VITE_PUBLIC_SITE_URL`** (the Vercel origin;
`vercel.json` proxies `/p/*` through to Convex, so shared links live on the
app's own domain), falling back to `VITE_CONVEX_SITE_URL`.

That extra variable is not redundant — **do not collapse it back**.
`npx convex deploy --cmd` injects *both* `VITE_CONVEX_URL` and
`VITE_CONVEX_SITE_URL` into the build environment, derived from the deployment.
A real process env var outranks `.env.production` in Vite, so anything written
there under the Convex name works in every local build and is silently reverted
on every Vercel build. `tests/publicUrl.test.ts` guards this. Whichever
variable is used, it must be Vercel's stable alias, never a per-deployment URL.

### Hosting (Vercel)

`vellum-gilt.vercel.app`, auto-deploying from `main`. Config lives in
`vercel.json` and in the Vercel project settings:

- **Build command** (overridden in the dashboard, not in `package.json`):
  `npx convex deploy --cmd 'npm run build' --cmd-url-env-var-name VITE_CONVEX_URL`.
  Convex functions are pushed *first*, then the frontend is built against the
  deployment that was just pushed to — so the two can't drift.
- **`CONVEX_DEPLOY_KEY`** exists twice, one per environment, and the two must
  never swap: Production holds the **production** key, Preview a Convex
  **preview** key (added 2026-12-17). This is a security boundary, not
  tidiness: a preview branch holding a production key would push its
  functions and schema straight into prod. A preview build's log must name
  a branch-named preview deployment, never `gregarious-schnauzer-219`.
- **Deploy keys need index-creation rights** (learned 2026-08-09): the
  original key lacked `deployment:data:view`, so any deploy that had to
  **create an index** (which reads data to backfill it) failed on Vercel,
  while field-only schema changes and function pushes sailed through — the
  multi-tenancy migration was completed via a local `npx convex deploy`
  (full admin; `expect` TTY wrapper) + `npx vercel redeploy`. **Fixed
  2026-08-09**: Michael rotated in a full-permission production key and an
  index-creating deploy was proven green end-to-end. If this error ever
  reappears, the key was likely regenerated too narrow again.
- **Preview builds** (2026-12-17): the same build command, run with the
  preview key, makes `convex deploy` create (or reuse) a Convex preview
  deployment named after the Git branch, and inject *its* URLs as
  `VITE_CONVEX_URL`/`VITE_CONVEX_SITE_URL` over `.env.production`. Each
  branch therefore gets its own empty backend — no data, no users. Until
  then every non-`main` build failed at that step with "no Convex deployment
  configuration found", which is what a missing key looks like.
  Sign-in on a preview needs `JWT_PRIVATE_KEY`, `JWKS`, `OWNER_EMAIL` and
  `SITE_URL` on that backend; they come from the Convex project's **default
  environment variables, Preview only** — a key pair of its own, never
  prod's — and only reach preview deployments created after they were set.
  AI keys are deliberately not defaulted, so previews spend nothing. Known
  gap: published `/p/…` links minted on a preview point at the production
  domain and will not resolve.
- `cleanUrls: true` serves `dist/app.html` at `/app` and 308s `/app.html` → `/app`.
  `trailingSlash: false` kills `/app/`, which is the one URL that would break
  relative asset resolution under `base: "./"`.
- The `/p/:path*` rewrite proxies published pages to the deployment's
  `.convex.site`. Filesystem wins before rewrites, so it can't shadow real files.
- Cache headers: `/assets/*` immutable for a year (content-hashed), `sw.js` and
  the manifest `no-cache` — a cached service worker would pin users to an old
  shell. `/build.json` (2026-09-22) is `no-cache` **plus
  `Access-Control-Allow-Origin: *`**: it is the build's git sha, fetched by
  the packaged Mac app from its `file://` origin so `UpdateBanner.tsx` can
  tell the desktop build has fallen behind the site (the same sha is baked
  into the bundle as `__VELLUM_BUILD__` by `vite.config.ts`, from
  `VERCEL_GIT_COMMIT_SHA` on Vercel and `git rev-parse` locally). The
  file is emitted after the precache list is computed, so it is never in
  the offline shell — a cached copy would defeat the check.

Old `…convex.site/p/<slug>` links keep working; Convex serves that route
directly, so proxying is additive rather than a cutover.

### Data layer (three modes)

All components go through the `DataApi` interface in `src/data/api.ts` —
never through Convex hooks directly. `src/data/index.ts` picks the
implementation:

- **`offline.ts` (default)** — local replica + outbox synced to Convex.
  The app works fully offline; see below.
- **`real.ts`** (`VITE_DIRECT_CONVEX=1`) — direct Convex queries/mutations,
  no offline support. Escape hatch / debugging.
- **`mock.ts`** (`VITE_MOCK_CONVEX=1`) — in-memory + localStorage, no
  backend. Used by the Playwright e2e scripts. Its page-history sidecar is
  the one sanctioned exception to "edit the reducer, not the wrappers":
  history is a read-only projection that never feeds back into page state.

### Offline sync layer (`src/offline/`)

Local-first: reads always come from an in-memory replica of all pages
(persisted to IndexedDB); writes apply to the replica instantly and queue
in a durable outbox, replayed FIFO against Convex on reconnect.

- `store.ts` — the replica + the single reducer for all page mutations
  (mock mode reuses it; keep the two backends behaviorally identical by
  editing the reducer, not the wrappers).
- `outbox.ts` — durable write queue. Coalesces consecutive absolute-value
  ops per page, but never across order-sensitive ops (create/trash/…),
  never into the op currently being replayed, and (2026-08-13) **never
  past a differently-keyed *stamped* op on the same page**: `rename` and
  `updateContent` coalesce under separate keys yet share one server-side
  `contentUpdatedAt` clock, so `rename → type → rename` offline used to
  replay as `[rename@t3, content@t2]` — the server dropped the content
  op as stale and *returned success*, local `updatedAt` was already t3
  so reconcile saw no diff, and the typed text never left that device.
  `isStampedOp` in `ops.ts` is the list. All three are correctness rules,
  not optimizations.
- **Outbox keys are allocated by IndexedDB, not by the tab** (2026-08-13).
  The store is shared per origin while each tab counted its own `seq`, so
  two tabs collided: one `add` threw ConstraintError (swallowed into a
  `console.error`, op never persisted) and either tab's `complete`
  deleted the other's row. `OfflineDb.addOp(op)` now picks highest-live-key
  + 1 *inside* the write transaction and returns it; the outbox keeps the
  in-memory seq as its ordering handle and maps it to the durable key.
- `sync.ts` — sync engine: hydration, outbox drain, temp-id → real-id
  remapping, reconcile against the `pages.syncIndex` query. Reconcile only
  runs when the outbox is empty.
- Conflict policy: page-level last-writer-wins via `contentUpdatedAt` /
  `clientUpdatedAt` (see `updateContent`/`rename` in `convex/pages.ts`).
  Offline creates are idempotent via `clientKey`.

Invariants to preserve when touching `convex/pages.ts`:

- Every page-patching mutation must bump `updatedAt` (reconcile diffs on it)
  and null-guard a missing page (replayed ops race deletes).
- **Client clocks are clamped to server time** (`lwwStamps`, 2026-08-13).
  A client stamp is trusted to run behind — that's what LWW is for — never
  ahead: one edit carrying a far-future `clientUpdatedAt` parked
  `contentUpdatedAt` beyond every real clock, and every later edit then
  lost the comparison and returned *successfully* without writing,
  freezing that page on every device. Reachable from a wrong system clock
  or any shared editor. The stored stamp is read back through the same
  clamp, so an already-poisoned row heals itself.
- **A trashed page is never a destination parent** (2026-08-13):
  `create`/`move`/`duplicate` throw, since the result is a live page
  hidden from the tree (filters `inTrash`) *and* from Trash (lists only
  `trashRoot`), destroyed later with the trash root. `createWithDoc` is
  the exception — it inherits the trash instead of throwing, because
  dropping a replayed offline create would lose the page outright.
- Ops replayed from the outbox must be absolute-valued (e.g. the
  `toggleFavorite` / `setTemplate` `value` arg), never relative.
- **Every new `pages` field must also be added to `createWithDoc`'s args.**
  `toCreatePayload` sends the whole doc and the validator rejects unknown
  fields, so a missed field makes offline-created pages fail replay forever.
- `store.remapId` must rewrite temp ids everywhere they can hide, not just
  `parentId`: `pageLink` block props, relation values inside `props`, and
  `dbProps[].targetId`. Missing one leaves the replica pointing at a dead
  temp id after the create syncs (the server side is already covered by
  `mapIdsDeep`).

### Vault (end-to-end encryption)

One `vault: true` subtree whose pages are E2E encrypted: `title` is a
`"venc1:<iv>:<data>"` string, `content` a `{ __venc: 1, iv, data }` envelope
(AES-GCM-256, key = PBKDF2 of a passphrase that never leaves the device).
The vault **root** is exempt — its content is the plaintext `vaultMeta`
(salt + encrypted sentinel) and it renders `VaultView`, not an editor.

Layering (keep these boundaries):

- `src/lib/vaultCrypto.ts` — pure WebCrypto, no app imports, unit-tested.
- `src/lib/vaultSession.ts` — module-level session (like pageRegistry): the
  in-memory key (reload always locks; 15-min idle auto-lock), the vault-id
  set mirrored from the index, and the decrypted-title cache. React
  subscribes via `useVaultVersion()`.
- **Encryption happens only in `wrapVaultMutations`** (`src/data/index.ts`),
  wrapping whichever DataApi impl is active — so editor saves, renames,
  template application and history restore all encrypt at one choke point,
  and mock/offline/real behave identically. Reads stay ciphertext;
  `PageView`'s `VaultPageGate` decrypts per page (and refuses to mount an
  editor over content it couldn't decrypt — a save would clobber it).
- The server re-derives everything it enforces: `create`/`createWithDoc`
  inherit the flag from the parent, search fields are forced empty for
  vault pages, `setPublished` throws, `move`/`duplicate` fence the boundary
  (root stays movable), and `search` filters `vault` defensively.

Known v1 limits (all deliberate): no databases inside the vault, no
moving pages into/out of it (old plaintext history would leak; create
inside instead), no comments, no cross-boundary mentions, **no file or
image uploads** (audit fix 2026-08-12: storage blobs bypass the
encryption entirely, so `uploadForPage` in Editor.tsx throws on vault
pages and CoverPicker hides Upload via `allowUpload={false}` — lift only
by client-encrypting file bytes end-to-end), trashed vault
pages list as "Locked page", and `pageVersions` snapshots are ciphertext
(HistoryModal decrypts, and must keep decrypting before restore or the
wrapper would double-encrypt). One more, found 2026-08-13 and deferred:
**a temp id sealed inside vault ciphertext is never remapped** —
`store.remapId` rewrites by string match, so a sub-page created inside
the Vault *while offline* keeps pointing at a dead id after its create
syncs. Fixing it means remapping at decrypt time against a persisted
temp→real map (the id can land while the vault is locked).

Leak checklist when touching UI that shows titles: go through
`displayTitle()` from vaultSession (breadcrumbs, trash, exports, registry
in `App.tsx`) and exclude vault pages from recents/⌘K/mention pickers.

### Image upload compression

`useFileUpload` in `src/data/index.ts` runs every upload through
`maybeCompressImage` (`src/lib/imageCompress.ts`): raster images get
downscaled to ≤1600px long edge and re-encoded as WebP q0.8 (~5–40×
smaller); GIFs/SVGs/non-images and already-small files pass through, and
any failure falls back to the original file. Decision helpers are pure and
unit-tested; the end-to-end path is covered by `e2e-vault.mjs` (paste).

### Multi-tenancy (Phase 1, 2026-08-09 — docs/multi-user-plan.md)

Every workspace row (`pages`, `pageVersions`, `comments`) carries an
`ownerId`, and **every function scopes to the signed-in user** through the
choke points in `convex/lib/auth.ts`:

- `readOwnedPage` — null for missing AND foreign (reads can't probe ids);
  `writeOwnedPage` — null for missing, **throws "Not authorized"** for
  foreign (isolation tests assert loudly; the outbox drops the op);
  `pagesOf` — the `by_owner` index behind every list-shaped query.
- **Parent-ownership invariant:** create/createWithDoc/move/duplicate all
  reject foreign parents, so a subtree is single-owner and the `by_parent`
  walks need no per-row checks. `tests/isolation.test.ts` pins all of this
  — two users, every function attacked with the other's ids. Keep it green
  before anything ships.
- Search (and AI `_retrieve`) filter via the search index's
  `filterFields: ["ownerId"]`. Internal functions taking client-supplied
  ids (`_rowForFill`, `_retrieve`) take and enforce `userId`.
- `ownerId` is stamped server-side only; `createWithDoc` accepts-and-drops
  a client-sent one (same treatment as `publicSlug`).

**Quotas** (`convex/lib/quotas.ts`; the OWNER_EMAIL account is exempt):
50 MB files per user (enforced in `files.getFileUrl`, which returns a
`{url, error}` object rather than throwing — **a throwing mutation would
roll back the `storage.delete` reclaiming the refused file**); 2,000
pages; AI $0.10/user/month + $0.85/month non-owner pool, metered in
`ai.meteredChat` from OpenRouter's `usage.cost` (requested via
`usage: {include: true}`; conservative estimate + console.warn when
absent).

### Storage reclamation (2026-08-12)

Deleting a page now deletes its bytes. It did not until this landed:
`deleteForever`/`emptyTrash` dropped rows and sidecars and **nothing ever
called `ctx.storage.delete`**, so every upload outlived its page forever,
invisible to the quota (two such orphans were found on prod — and on dev,
which holds the same pre-migration copy). Mark-and-sweep. Two entry points
nominate candidate keys; a shared chain proves and destroys them:

- **`files._reclaimKeys` — targeted.** A deletion knows which storage keys
  it released, so `deleteForever` / `emptyTrash` / `account.wipeUser`
  collect them (from the pages **and their `pageVersions`**) and
  `scheduler.runAfter(0, …)` hands them over. It needs **no grace
  period**, and that is a load-bearing distinction: the key set comes from
  deleted content, never from scanning storage, so an upload still in
  flight for another page can't be caught by it.
- **`files._sweep` — global, grace-guarded.** Daily cron (`convex/crons.ts`,
  `crons.cron("0 4 * * *", …)` — the guidelines forbid the `crons.daily`
  helper) for what the targeted path structurally cannot see: uploads
  abandoned before their block was saved, blobs predating the `files`
  table, and references freed when a snapshot ages out past
  `MAX_VERSIONS_PER_PAGE`. Here `SWEEP_GRACE_MS` (24 h) **is** required —
  a brand-new upload legitimately has no referrer yet.

**Both halves only nominate candidates** (2026-08-13). Proving a key
unreferenced means reading every page and every version, which no single
transaction can do past a few thousand documents — the old one-transaction
scan worked on a small workspace and would then have started throwing,
leaving bytes unreclaimable forever and silently. So the mark phase is a
chain of scheduled batches carrying its state in arguments:
`_reclaimKeys` / `_sweep` → **`_prove`** (paginated over `pages`, then
`pageVersions`) → **`_destroy`**. The decisive property is unchanged:
**nothing is destroyed until both tables have been walked to the end**, so
a delete is never made on partial information; a pass that finds every
candidate referenced stops the chain early. Consequences: `_sweep` returns
`{scanned, candidates}` and *not* a deletion count, so
`npx convex run files:_sweep '{}' --prod` returns before the deleting
finishes (check with `admin:storageReport` after), and tests assert state
after `finishAllScheduledFunctions` rather than a return value. Accepted
cost, stated rather than engineered around: a chain isn't serializable, so
there is a seconds-wide window in which pasting a candidate's raw
`/api/storage/…` URL into an already-scanned page would lose it.
`scanReferences` survives unbatched for `admin:storageReport` only — an
owner CLI query, run by hand.

Invariants, all of which have tests that fail loudly if broken:

- **A file is kept unless proved unreferenced.** The scan covers live
  pages *and* `pageVersions` (history must survive a restore), and is
  deliberately **global**, not per-owner — one workspace embedding
  another's URL must not lose it when the first is deleted. The batch
  boundary is part of this invariant: `tests/fileReclaim.test.ts` puts the
  only reference in the *last* batch, which is the shape of every
  scanning bug (`.paginate()` rather than a `_creationTime` cursor,
  because ties would be skipped — trivially so under the suite's frozen
  clock).
- **Match on the key, never the URL.** `lib/fileRefs.ts` compares the
  `/api/storage/<key>` segment, so `migrate.ts` rewriting the deployment
  host can't strand every file.
- **`collectStorageKeys` walks the whole document, not `content`.** Covers,
  database row `props` and bookmark props all hold storage URLs; a
  field-specific walker would delete live images the day a new block type
  ships. Adding a block type needs no change here — that is the point.
- Unresolvable blob → keep. `dryRun: true` reports without deleting.
- **Vault ciphertext is a blind spot, not a clean miss** (fixed
  2026-08-13). A storage URL sealed in a `{__venc,iv,data}` envelope is
  base64 — `collectStorageKeys` sees no `/api/storage/` and reports
  nothing, and the sweep read "nothing" as "unreferenced". So the mark
  phase now returns a `ReferenceScan` (`{keys, opaqueVault}`), and both
  deletion paths keep any blob uploaded before
  `VAULT_UPLOADS_BLOCKED_MS` while unreadable vault content exists.
  The bound matters in both directions: without it one encrypted page
  would switch reclamation off forever; without the guard the nightly
  cron deletes live vault images. **Lifting the vault upload ban means
  revisiting this**, not deleting it. `admin:storageReport` reports
  `vaultOpaque` so "unreferenced" is read as a floor, not a verdict.

`admin:storageReport` is the answer to "is it really gone?" — it reads
`_storage` (ground truth), unlike `usageOverview`'s `fileMB`, which reads
the `files` table and therefore reported **0 MB while 555 KB sat on prod**.

**Owner CLI tools** (`convex/admin.ts`, all internal — unreachable from
clients): `mintInvite`, `listInvites`, `usageOverview`, `storageReport`,
`backfillOwnerBatch` (migration; loop until `{done: true}`),
`migrationGate` (all-zeros before minting invites), `ownerUserId`.

**CLI impersonation changed:** `--identity '{"subject":"owner|cli"}'` now
reads as a user with no pages. Resolve the real id first
(`npx convex run admin:ownerUserId '{}' --prod`) and use
`'{"subject":"<thatId>|cli"}'`. `scripts/e2e-offline.mjs` does exactly
this.

**Tests** use real `users` rows (`tests/helpers.ts`): identities are
`${userId}|session` because functions compare `Id<"users">` — a made-up
subject fails id validation. `process.env.OWNER_EMAIL` is set by helpers.

### Sharing (Phase 2, 2026-08-11 — docs/phase2-sharing-design.md)

A `shares` row grants one user access to one page **and its whole subtree**
(sound because subtrees are single-owner), role `viewer` or `editor`.
Access resolves through **`getAccessiblePage(ctx, userId, id, need)`** in
`convex/lib/auth.ts` — owner wins; otherwise the ancestor chain is walked
for shares, highest role wins. Same null/throw contract as the Phase 1
pair; vault pages are never accessible to non-owners, trashed shared pages
read but never write. **Every function stays owner-only until deliberately
switched to it** — currently the nine content mutations (updateContent,
rename, setIcon/Cover, setPageOptions, setRowProp, updateDbProps,
setView/s), get/getMany, creates, and `ai._rowForFill`. Move, trash,
duplicate, publish, favorites, templates, history, comments, and share
management stay owner-only on purpose (see the design doc's role table).

- **Creates inside a shared subtree inherit the PARENT's ownerId** (and
  quota); `createWithDoc`'s clientKey idempotency therefore checks
  *accessibility*, not ownership. The `role` arg is accepted-and-dropped
  like `publicSlug`.
- **Sync:** `syncIndex` unions owned + shared subtrees, stamping each
  shared entry (and `getMany` each shared doc) with a viewer-relative
  `role`. Reconcile diffs on **(updatedAt, role)** — a role change never
  touches the page. Revocation = absence from the index = local delete;
  a stale client's writes throw and the outbox drops them.
- **Client:** `useShares()` on the DataApi (server-only, like publish);
  People section in the Share popover; "Shared" sidebar section renders
  `index.sharedRoots` (role + parent not in replica); Library gets a
  Shared tab. Viewer role reuses the `locked` read-only path. Owner-only
  affordances hide when `page.role` is set — including TemplatePrompt
  (it composes owner-only `duplicate`) and the sidebar Recents section
  (shared pages sort by the owner's edits, not my activity). The owner's
  `isFavorite`/`isTemplate` flags ride shared docs and must never
  populate the sharee's sections.
- `shares.listForPage` is a read: foreign pages return `[]`, never throw.
- Tests: the sharing matrix lives in `tests/isolation.test.ts` (three
  identities: owner/sharee/stranger); UI in `scripts/e2e-sharing.mjs`.
- Deferred to a follow-up pass (design doc, "Deferred"): people-mentions,
  edited-by activity, comments/history for sharees, per-user favorites,
  server-side shared search, a Help Center guide for sharing.

### Auth

Convex Auth with a single Password provider (`convex/auth.ts`). Sign-up
is **invite-code gated** (Phase 1): the code rides the sign-up form as a
transient `inviteCode` user field (declared on the overridden `users`
table) and is validated + redeemed in `callbacks.afterUserCreatedOrUpdated`
— transactional with user creation, so a bad code aborts the sign-up and a
raced code admits exactly one account. The logic lives in
`convex/lib/invites.ts` (the callback isn't reachable from convex-test).
`OWNER_EMAIL` no longer gates sign-in; it now marks the account that is
quota-exempt, invite-exempt, and admin. Password policy runs in
`authorize` *before* any write, so a weak password can't burn a code.
Account deletion (`account.wipeUser`) erases one user's data; the owner is
refused while other accounts exist, and factory-resets when alone.

`OWNER_EMAIL`, `SITE_URL`, `JWT_PRIVATE_KEY` and `JWKS` are **per-deployment**
env vars, so a new deployment needs all four before anyone can sign in. The dev
set was written by `npx @convex-dev/auth`; prod's were generated with the
`jose` snippet from the Convex Auth docs and set via `--from-file` (see the
CLI gotchas below). `SITE_URL` must be the hosted origin, not `.convex.site`.

- **Every public function in `convex/` must start with
  `await requireUser(ctx)`** (`convex/lib/auth.ts`). The convex-test suites
  bind an identity with `.withIdentity({ subject: "owner|test" })`;
  `tests/pages.test.ts` has a regression test asserting anonymous calls are
  rejected.
- **Password policy** (2026-08-05): `convex/lib/passwordPolicy.ts` — 12+
  chars with lower/upper/digit/symbol — is shared by the server (wired as
  the Password provider's `validatePasswordRequirements`, which Convex Auth
  runs on **signUp/reset flows only, never signIn** — the existing owner
  password keeps working) and by the login screen's live checklist, so the
  UI can't drift from what the server enforces. `tests/passwordPolicy.test.ts`.
- **Login screen** (redesigned 2026-08-05): split layout — a constant
  ink-dark brand panel echoing the landing identity (Newsreader serif,
  loaded in the *app* entry via `@fontsource` imports in `Auth.tsx`) beside
  a form pane that follows the app theme. The sign-up flow disables submit
  until the checklist passes and the confirm field matches. Selector
  contract: `e2e-offline.mjs` pins `.login-card`, `input[name=email]`,
  `input[name=password]`, `.login-submit`; `e2e-landing.mjs` accepts
  `.login-screen` — keep all of them through any restyle.
- **Signing out erases the local replica** (`signOutAndClearDevice` →
  `clearLocalWorkspace`, 2026-08-13). The IndexedDB database is named for
  the app, not the user, so on a shared device the next person to sign in
  used to open the previous user's pages *and* inherit their queued
  outbox, where a root create replayed under the new `ownerId`. Harmless
  when Vellum was single-user; Phase 1/2 made it a cross-account path.
  Unsynced writes are confirmed before being discarded, the engine is
  stopped and the connection closed first (an open handle blocks
  `deleteDatabase`), and Settings' "Sign out everywhere" takes the same
  path.
- Client wiring is `ConvexAuthProvider` + `AuthGate` (`main.tsx`,
  `src/components/Auth.tsx`). Offline rule: a machine with a prior session
  (localStorage `vellum:hasSession`) may open its local replica while
  unauthenticated, but the sync engine's transport stays gated —
  `setSyncAuthorized` in `src/offline/runtime.ts` — because `drainOutbox`
  treats server rejections as deterministic and would otherwise DROP queued
  edits while logged out. Mock mode bypasses auth entirely.
- Ad-hoc/scripted calls need an impersonated identity (any subject works;
  the CLI already holds the admin key):
  `npx convex run pages:list '{}' --identity '{"subject": "owner|cli"}'`.
  `scripts/e2e-offline.mjs` uses exactly this for its server-side checks
  and cleanup, and signs into the real UI with `VELLUM_E2E_PASSWORD`
  (email defaults to the deployment's `OWNER_EMAIL`).

### Settings & account management (2026-08-05)

`SettingsModal.tsx` (sidebar gear, ⌘, or the ⌘K "Settings" action):
Account (email, change password), Security (sign out everywhere, Touch ID
credential removal, Vault lock), Appearance (theme), and a danger zone
(delete account + erase workspace). Server side is `convex/account.ts`:

- Every credentialed operation re-verifies the password with
  `retrieveAccount` — the same scrypt check `signIn` uses — so an open
  session alone can't change or destroy the account. Wrong passwords
  surface as a readable ConvexError.
- `changePassword` also runs `assertPasswordPolicy` (a change can't weaken
  the sign-up policy) and the client re-seals Touch ID credentials after a
  successful change so the biometric button doesn't go stale.
- `deleteAccount` → `wipeEverything` (**must stay `internalMutation`**):
  deletes pages, pageVersions, comments, every `_storage` file and all
  auth tables — after it, the deployment is factory-fresh and the sign-up
  flow works again. The client then clears the Touch ID keychain entry,
  the session flag, and the IndexedDB replica.
- **The erase is split, deliberately** (2026-08-13): the auth records and
  the `users` row go in the caller's transaction, so the account stops
  working the moment the call returns; the *content* drains in scheduled
  batches of 50 (`_wipeUserContent`, `_wipeEverythingBatch`). One
  transaction over every page, version and comment a user owned stops
  working once a workspace is big enough, and the failure mode was a user
  unable to delete their account at all. `shares` gained a `by_owner`
  index so both directions of a grant resolve without scanning the table.
  Tests must `finishAllScheduledFunctions` — and convex-test only advances
  scheduled work under fake timers installed **before** the mutation.
- Account calls flow through `useAccount()` on the DataApi (offline mode:
  `convexClient()` + connected gate; mock: `available: false`, Settings
  shows a demo note and hides the auth-provider-dependent sections — they
  can't mount without `ConvexAuthProvider`).
- `scripts/e2e-settings.mjs` covers the UI; `wipeEverything` and
  `account.me` are convex-tested. The changePassword failure path can be
  exercised non-destructively against prod:
  `npx convex run account:changePassword '{"currentPassword":"wrong…","newPassword":"…"}' --identity '{"subject":"owner|cli"}' --prod`
  must throw "current password is incorrect" and change nothing.

### Editor (`src/components/Editor.tsx`)

BlockNote with custom block specs registered on one shared `schema`:

- `pageLink` (`PageLinkBlock.tsx`) — *block-level* link to another page,
  inserted by the `/` menu's "Sub-page"/"Database" items. Stores only
  `pageId`; title/icon are looked up live from the page registry.
- `pageMention` (`PageMentionInline.tsx`) — the `@` menu's *inline* chip
  (custom inline content, not a block), so a mention sits mid-sentence.
  Note `createReactInlineContentSpec` returns the spec itself, unlike
  `createReactBlockSpec`, which returns a factory.
- `equation` (`EquationBlock.tsx`) — KaTeX display math; LaTeX lives in
  block props.
- `callout` (`CalloutBlock.tsx`) — tinted box with an emoji + color popover.
- `toc` (`TocBlock.tsx`) — auto-updating table of contents; reads heading
  blocks via `editor.onChange` and scrolls to `[data-id]` targets.
- `embed` (`EmbedBlock.tsx`) — live iframe player for YouTube, Vimeo, Loom,
  Spotify, Figma, CodePen, Google Drive/Maps, or any framable URL. The
  URL→iframe-src resolution is a pure helper (`src/lib/embeds.ts`, tested in
  `tests/embeds.test.ts`) — add providers there, not in the component.
  BlockNote's built-in `video` block renders a raw `<video>` element and
  therefore *cannot* play provider URLs; that's why this block exists. The
  iframe is sandboxed and the original URL always stays reachable in the
  footer, because sites that refuse framing render blank with no detectable
  error. Note the slash menu ranks title matches above alias-only ones
  (`getSlashItems`) — without that, BlockNote's "File" item (whose aliases
  include "embed") wins the Enter key on `/embed`.
- `bookmark` (`BookmarkBlock.tsx`) — Notion-style web bookmark card. All
  state lives in block props, so it persists through the normal
  `updateContent` path (no schema change, no outbox op). Metadata comes from
  the `linkPreview.fetchMeta` action — the renderer can't fetch other origins
  — but the card never depends on it: a failed/offline fetch still renders a
  hostname card with a retry.

Custom blocks render outside the main React tree and **can't use React
context** — they reach the app through module-level registries
(`pageRegistry.ts`, `editorRegistry.ts`, `linkPreviewRegistry.ts`).

Two `SuggestionMenuController`s (`/` and `@`) share
`suggestionMenuFloatingOptions` — custom floating-UI middleware enforcing a
min menu height so the popover flips above the caret near the viewport
bottom instead of clipping. Keep the `@floating-ui/react` dependency pinned
to the version BlockNote resolves.

Two overlays float over the editor rather than injecting DOM into
ProseMirror (fragile): `CodeCopyOverlay` (copy code, block's top-right) and
`BlockAnchorOverlay` ("Copy link to block", right-hand margin). **Keep the
anchor button out of the left gutter** — BlockNote's drag handle and "+" sit
there and swallow the click.

### Right-to-left text (2026-09-23)

Hebrew/Arabic work alongside English on the same page, with direction
**derived from the text, never stored** — so old, synced and pasted
content all get it, and nothing in the schema changed.

- **Editor:** `src/lib/autoDir.ts` is a BlockNote extension whose
  ProseMirror plugin puts a `dir="auto"` node decoration on every
  `blockContainer` (`.bn-block-outer`), so each block resolves its own
  direction from its first strong character. A decoration, not a DOM
  write — BlockNote owns that DOM and would clobber an attribute set from
  outside. BlockNote's layout is left-anchored, so `app.css` mirrors it
  under **`:dir(rtl)`** (nested-group indent and guide line, the depth
  animation, checkbox spacing, the quote bar). **`build.cssTarget` in
  `vite.config.ts` must stay** — without it the minifier lowers `:dir()`
  to a `:lang(he), :lang(ar)…` list that never matches (lang is `en`),
  so mirroring worked in dev and vanished in every build (shipped that
  way once). CI re-runs `e2e-rtl` against the minified preview build. `[dir="rtl"]` would never
  match — the attribute is `auto`; `:dir()` matches the resolved value.
- **Fields and labels:** one CSS rule — `unicode-bidi: plaintext` on
  every input/textarea and the label classes listed under "RIGHT-TO-LEFT"
  in `app.css` — rather than `dir` on ~40 components (verified in
  Chromium: plaintext resolves inputs, textareas and blocks by content).
  Navigation labels (sidebar, tabs, breadcrumbs, ⌘K…) add `text-align:
  left` so Hebrew names stay beside their icon. **A new text-bearing
  class must be added to that list.**
- **Chat replies:** `ChatMarkdown` puts `dir="auto"` on each block and on
  lists *and* items (the list's side decides where markers go).
- **Published pages and HTML/PDF export:** `withAutoDir`
  (`convex/lib/htmlDir.ts`, shared by `publicHtml.ts` and `exporters.ts`)
  tags block elements with `dir="auto"` as a string pass — the published
  page is server-rendered and PDF export runs with JS disabled — and both
  stylesheets use logical properties (`padding-inline-start`,
  `border-inline-start`) so quotes and list indents flip.
- Deliberately **not** mirrored: the app chrome itself (sidebar on the
  left, BlockNote's drag handle/+ in the left gutter), as in Notion.
- Tests: `scripts/e2e-rtl.mjs` asserts geometry (checkbox right of the
  text, nested indent from the right, English stays LTR, survives reload);
  `tests/htmlDir.test.ts` covers the helper and published pages.

### Backlinks

`extractPageLinks` (`convex/lib/pageLinks.ts`) is shared by the server
`pages.backlinks` query (direct mode) and the client replica hooks
(`storeHooks.ts`, offline/mock modes) so both agree on what counts as a
link. It walks `PAGE_REF_TYPES` — exported from the same file and reused by
`store.ts`'s `rewriteContentIds`, so a new reference type can't be taught to
one and forgotten in the other. `PageView.tsx` renders the "Linked mentions"
section from it.

### Block anchor links

"Copy link to block" yields `…#/page/<pageId>/block/<blockId>` — a URL hash,
not a custom scheme, so the same string works in the browser build and in
Electron. `App.tsx` parses it on load and on `hashchange`, navigates, then
`scrollToBlock` polls for the target (the editor mounts asynchronously) and
flashes it. See `src/lib/anchors.ts`.

### Databases (`src/components/database/`)

**Saved views** (2026-08-08): a database carries `views: DbView[]` — each
view is a named tab with its own layout (`kind`: table/board/calendar/
gallery/timeline), compound filter, multi-sort, and grouping config. The
whole array syncs via the absolute-valued `setViews` mutation (coalesces in
the outbox like `updateDbProps`). `BoardView`/`GalleryView` share card
rendering via `CardProps.tsx`.

- **Legacy derivation:** a database with no `views` renders five derived
  tabs (ids `__table`…) seeded from `activeView`/`boardGroupBy`/`calendarBy`
  and any pre-saved-views localStorage filter/sort (`derivedViews` in
  `lib/dbviews.ts`). The first view-config edit materializes the array;
  after that the legacy trio is a **read-only fallback — never dual-write
  it**. Mock-mode seeds still use `activeView` and need no migration.
- **Filters** are compound: one `FilterGroup` per view — a single And/Or
  over rules plus at most **one** level of nested groups, the cap the
  schema validator enforces (Convex validators can't recurse). Every
  property type filters; evaluation is client-side (`matchFilterGroup`).
  **Relation filters are presence-only on purpose**: page ids inside
  `views` would need temp-id remapping (`store.remapId` doesn't walk it).
  A rule with an unfilled operand matches everything, so adding a filter
  never blanks the view. Text/number operands commit on blur/Enter — every
  commit is a synced mutation.
- **Per-device, not synced:** the selected tab (`activeViewId`),
  collapsed table groups, and the in-database search term
  (`loadViewState`, which must default any newly added key: state
  persisted by an older build won't have it).

`relation` properties store an **array of row page-ids** in `props`, with the
target database on `dbProp.targetId`. `targetId` is `v.string()`, not
`v.id("pages")` — offline clients hold temp ids until their create replays,
and `dbProps` rides through `createWithDoc`. Chips resolve titles live from
the page index, so renames propagate and deleted targets just drop out.

Three property types are **computed at render and never stored**:
`createdTime` / `lastEditedTime` (read `_creationTime` / `updatedAt` off the
row) and `rollup` (aggregates a property of the rows reached through a
relation column — see `computeRollup` in `lib/dbviews.ts`). Because they
read the row rather than `props`, `Cell` takes the whole `row` plus its
sibling `dbProps`; rollups additionally need `index.byId`, and unresolvable
ids (deleted row, unsynced temp id) drop out rather than erroring. Adding a
type to `PropType` forces updates in `PROP_TYPE_META`, `Cell`, `CardProps`
and `sortValue` — let the typechecker find them.

Date properties hold **either** a bare `"YYYY-MM-DD"` string (everything
written before ranges existed) **or** `{ start, end }`. Nothing reads the raw
value — go through `parseDateValue` / `makeDateValue` / `formatDateValue` in
`lib/dbviews.ts`, which keeps both shapes interchangeable and means no
migration was needed. `makeDateValue` deliberately stores the narrower
string when there is no end date.

The **timeline** view (`TimelineView.tsx`) is a Gantt chart over that
property; it reads the view's `calendarBy` (same field the calendar layout
uses) rather than adding a second "which date column" field. Undated rows
are listed under the chart instead of being dropped.

**Formula** properties (`formula` on `dbProp`) are computed at render like
rollups — never stored. The language lives in `src/lib/formula.ts`: a
hand-written tokenizer + precedence-climbing parser, deliberately **not**
`eval`/`Function`, because the expression is user input evaluated on every
render. `computeFormula` (`lib/dbviews.ts`) bridges it to a row, flattening
each referenced property to a scalar and passing a `seen` set so two
formulas referencing each other terminate instead of recursing forever.

### Row peek (`PeekModal.tsx`)

Database rows open in a centered overlay rather than navigating. It reuses
`PageView` wholesale and is triggered by a `vellum:peek` window event
(`requestPeek` in `state.tsx`), the same indirection as `vellum:navigate`.

Two editors can therefore be mounted at once. `Editor` unregisters via
`clearActiveEditor(editor)`, which is a no-op unless that editor is still the
active one — an unconditional `setActiveEditor(null)` lets a closing peek
wipe the registration of the page still on screen.

### Templates

`isTemplate` marks a page as a template: `usePagesIndex` pulls those roots
out of the tree into `index.templates` (their children stay in `children` so
the subtree still renders). Instantiating is `duplicate` with
`{ asInstance: true }` — clears the flag on the root copy only.

`TemplatePrompt` in `PageView.tsx` offers templates on an empty page and
applies one by *composing existing mutations* (`updateContent` + `setIcon` /
`setCover` + one `duplicate` per child) — no new mutation, so it works
offline. It must bump the `<Editor>` key afterwards: `initialContent` is
memoized on `page._id`, so a mounted editor won't show content written
underneath it.

### Page history

Server-side snapshots in a separate `pageVersions` table, captured by
`updateContent` before it overwrites (throttled by
`convex/lib/versions.ts`, pruned to `MAX_VERSIONS_PER_PAGE`). Deliberately
outside the replica: no sync-index entry, no reconcile, no outbox op — so
it's online-only, like Notion's. `HistoryModal.tsx` restores through the
ordinary `updateContent` mutation, which makes the restore itself undoable.

Restoring must also repaint the open editor via
`getActiveEditorFor(pageId)`. BlockNote owns its document once mounted and
never re-reads the replica, so persisting alone leaves stale text on screen
*and* lets the editor's next debounced save undo the restore.

### Comments

Same shape as page history: its own `comments` table, never mirrored by the
replica, so it stays out of `syncIndex`, reconcile and the outbox. Comment
mutations deliberately **do not bump the page's `updatedAt`** — a comment
isn't an edit, and churning that timestamp would confuse reconcile and LWW.
Offline, `useComments().available` is false; it's also inert for a page whose
id is still a temp id (nothing to attach to server-side yet).

Because offline mode has no `ConvexProvider`, server-only reads (history,
comments, link previews) are plain callbacks through `convexClient()` —
never `useQuery`. See `useVersionHistory` / `useComments` / `useLinkPreview`
in `src/data/`. They're not reactive, so callers refetch after each write.

### Export / import

`src/lib/exporters.ts`, driven from `PageMenu`. Markdown/HTML/CSV export,
Markdown+HTML import, and PDF. They act on the *mounted editor* through
`editorRegistry`, so they only work for the page on screen.

`printableHtml` is the one document template shared by HTML export and PDF —
BlockNote's `blocksToHTMLLossy` emits unstyled semantic HTML, so that
stylesheet is the entire appearance of an exported file. PDF has two paths:
Electron renders it in the main process (`vellum:export-pdf` → hidden window
with `javascript: false` → `printToPDF` → native save dialog), while the
browser build can only hand the same HTML to the print dialog — hence the
distinct `"saved"` vs `"printed"` results.

### Publish to web

`pages.setPublished` mints an unguessable `publicSlug`; the HTTP action at
`/p/<slug>` (`convex/http.ts`) serves that page to anyone, with no auth. It
is the **only** unauthenticated route in the backend, so treat its
invariants as security-critical:

- **The slug is the access control.** Unpublishing clears it (rather than
  setting a flag), which permanently kills the old URL. Publishing an
  already-published page keeps the slug so a double-click can't invalidate a
  link that's been shared.
- `pages.bySlug` is an `internalQuery` precisely because it skips
  `requireUser` — it must stay unreachable from any client.
- A trashed page stops being served even while it holds a slug.
- HTML comes from `convex/lib/publicHtml.ts` (BlockNote can't run
  server-side). Everything is escaped, `href`/`src` are restricted to
  http(s), and **links to other pages render as plain titles, never URLs or
  ids** — a published page must not leak the existence of private ones.
  `tests/publicHtml.test.ts` covers each of those.
- `publicSlug`/`publishedAt` are stripped in `toCreatePayload` *and* accepted
  (then dropped) by `createWithDoc`, so a slug can never ride along on an
  offline create and permanently break that page's replay.

Publishing is server-only, like history and comments: `usePublish()` goes
through `convexClient()` and reports `available: false` while offline.

The URL the user is shown comes from `publicUrlFor()` and points at the Vercel
origin, which proxies `/p/*` back to this action — see "Hosting" above. Convex
still serves `…convex.site/p/<slug>` directly, so links minted before the proxy
existed keep working; the slug is what matters, not the host. The service
worker must never cache either form (a cached page would outlive an unpublish).

### Landing page (`index.html`, `src/landing/`)

Static markup + one stylesheet + ~35 lines of vanilla TS. `landing.ts` only
does three things: swap `[data-cta]` copy to "Open Vellum" when localStorage
`vellum:hasSession` is set (the same flag `Auth.tsx` writes), toggle the nav's
scroll border, and fill the footer year.

Design system (2026-08-05 redesign): "ink on vellum" — warm paper-white
ground, near-black ink, one vermilion accent used as *rubrication* (pilcrows,
eyebrows, the caret, primary buttons). Headlines are Newsreader, bundled the
same way as Inter via `@fontsource-variable/newsreader` imports in
`landing.ts` (never a CDN `<link>` — the PWA precache picks the woff2 files
up from the bundle). The hero is a hand-built fake Vellum document (the
`.sheet`) whose page title *is* the `<h1>`; its load animation, checkbox
ticks and caret are pure CSS and all disabled under
`prefers-reduced-motion`. The e2e suite pins the skeleton — `.hero h1` copy,
**9** `.feature` cards, **7** `.deep .row`s (AI and people-sharing rows
added 2026-08-12, with hand-built CSS mocks `.agent-mock`/`.share-mock`),
`#features/#ai/#people/#vault/#sync/#publish/#helpcenter` anchors, the
footer's `/legal#…` links, and `[data-cta]` hrefs — so structural edits
must update `scripts/e2e-landing.mjs` in the same commit. A `.helpband`
section markets the Help Center before the final CTA. (`e2e-pwa.mjs` also asserts the
`.hero h1` copy for its offline check; a headline rewrite has to touch that
one too.) The nav and footer both carry a `/help` link — `e2e-help.mjs`
checks the nav one, so don't drop it in a restyle. `assets/hero.png` is currently
unreferenced (the sheet replaced it) but still written by
`capture-landing.mjs`.

### Help Center (`help.html`, `src/help/`)

Twenty-one guides covering every feature (AI assistant and
sharing-with-people added 2026-08-12), at `/help`, linked from the
landing nav and footer. Static markup plus ~90 lines of vanilla TS; **`help.ts`
imports `landing.css` before `help.css`**, so the design system (tokens, nav,
buttons, eyebrows, `kbd`, footer) is inherited rather than duplicated — a
landing restyle restyles the Help Center with it.

- One `<article class="guide" id="…">` per guide; `help.ts` shows exactly one
  at a time from the URL hash, so `/help#formulas` is a real link and the
  back button works. Prev/next footers are **generated from the index order**
  — adding a guide means adding one index link and one article, nothing else.
- Search filters the index against each guide's full text, not just titles.
- `scripts/e2e-help.mjs` pins the skeleton (21 index links ↔ 21 articles, no
  orphans either way, hash routing, search, CTA hrefs), the same way
  `e2e-landing.mjs` pins the landing page. The hero copy says
  "Twenty-one short guides" — the count lives in prose AND in the suite,
  so adding a guide touches both.
- **The guides' claims are themselves tested**: `scripts/e2e-guide-*.mjs`
  (basics, writing, organizing, databases, sharing) drive the real UI in mock
  mode and assert each documented step, and `tests/publishFlow.test.ts` covers
  the publish/unpublish lifecycle the sharing guide describes (mock mode can't
  — its `usePublish` returns a slug without storing one). Re-run them after
  changing behaviour the guides describe, or the documentation silently rots.
- `sw.js`'s `offlineFallbackFor` maps `/help` to its own precached entry, so
  the guides are readable offline instead of falling back to the workspace.

Screenshots in `src/landing/assets/` are generated by
`scripts/capture-landing.mjs` against a **mock-mode** server and committed —
mock mode so the shots can never contain real notes. Re-run it when the UI
changes; it seeds its own workspace and needs no arguments.

### PWA (`src/pwa/`)

Hand-rolled service worker, emitted as `dist/sw.js` by the `vellumPWA()`
plugin in `vite.config.ts` (it hashes the shell file list into the cache name
so each build evicts the last). `registerSW()` is called from all three
entries and no-ops unless `import.meta.env.PROD` on an http(s) origin outside
Electron.

`sw.js` has three rules that are correctness, not performance:

- **Cross-origin requests are never touched.** This is what keeps every
  Convex request — websocket, HTTP actions, file storage — off the worker. A
  cached mutation response would be a data-correctness bug.
- **`/p/*` is never cached.** A cached published page could outlive an
  unpublish, which is a privacy leak.
- Non-GET is never cached.

`scripts/e2e-pwa.mjs` asserts all three plus offline boot. It needs a built app
over http, so `vite preview` rather than the dev server — but **preview is not
sufficient**: it serves `/app.html` as a plain 200 where Vercel 308s it, which
is precisely how the offline shell shipped broken once. Re-run with
`E2E_URL=https://vellum-gilt.vercel.app` after deploying.

A second preview-only difference, worth knowing before chasing a phantom bug:
**preview answers `/assets/*` with `Vary: Origin`**, and no cached response can
satisfy that, so a page whose assets are only in the Cache API renders bare
offline. Vercel sends no `Vary` there. The suite sidesteps it by visiting each
entry online before the offline pass.

The precache list is built from the emitted bundle, but the three HTML entries
are mapped to their **canonical URLs** (`/`, `/app` and `/help`) rather than
their filenames. A cached *redirected* response cannot answer a navigation
request (those carry `redirect: "manual"`), so caching `/app.html` behind
`cleanUrls` silently breaks offline boot. Landing screenshots and the
`.ttf`/`.woff` font fallbacks are excluded from the precache and left to the
runtime cache.

`offlineFallbackFor` decides which entry a failed navigation falls
back to (`/` for the root, `/help` for the guides, `/legal` for the
legal pages, `/app` for everything else). A new entry that isn't taught to it is precached but unreachable
offline — the navigation lands on the workspace shell instead.

### Code splitting (2026-09-22)

The workspace entry (`app-*.js`) was 1.74 MB / 515 KB gzip with everything
static. Three pieces now load on demand, cutting it to ~1.43 MB / 418 KB:
**KaTeX** (`katex-*.js`, ~260 KB — `EquationBlock.tsx`), the **AI chat
panel** (`AiChatPanel-*.js` — `App.tsx`) and the **database layouts**
(`DatabaseView-*.js` — `PageView.tsx`). Rules that keep it invisible:

- **Not `React.lazy`/`Suspense`.** `src/lib/lazyModule.ts` is a tiny
  external store: once a Suspense boundary has shown its fallback React
  holds the real content back ~300 ms (its anti-flicker throttle), which
  measured as first paint of the open page going from 120 ms to ~390 ms
  for a chunk that arrived in 40. `use(wanted)` starts the load and
  re-renders on arrival; `get()` is the non-hook read for code that runs
  after a gate (`PageBody`). No error boundary.
- **A failed chunk load is terminal for the document — do not add a
  retry.** Browsers memoize a rejected `import()` in the module map, so
  re-issuing it returns the same rejection without a request (the first
  version of `lazyModule` did exactly that and every "retry" path was
  inert; adversarial review 2026-09-22). `failed: true` is therefore
  sticky, and recovery is explicit: `ChunkFailed.tsx` renders the notice
  with a **Reload** button (flushes edits, then `location.reload()`;
  disabled while offline, where a reload would land on the browser's
  error page), used by `PageBodyGate` for databases and by `App.tsx` for
  the AI panel — which must show *something* when open-and-failed,
  because ⌘⇧J hides the launcher and an empty panel would be a dead end.
  Equations are the one surface with nowhere to mount that notice: they
  fall back to showing the raw LaTeX source. `IconPicker`'s `React.lazy`
  emoji picker has the same memoized-failure exposure and was left alone.
- **Every lazy chunk is warmed** (`src/lib/warmChunk.ts`: ~2.5 s after
  boot, at the next idle moment — not immediately, when the main thread
  is still mounting the editor) and again on intent (launcher hover/focus,
  an equation block mounting). So ⌘⇧J and opening a database normally
  find the chunk resident; the accepted trade-offs are a `.page-loading`
  flash for a database opened within seconds of a cold boot, and ⌘⇧J
  showing nothing until the panel chunk lands.
- **Nothing stands in for a lazy surface.** No `.ai-panel` placeholder
  (`.main-col` narrows once, when the real panel mounts), and
  `PageBodyGate` holds a database's *whole* body so title and table still
  appear together. The gate only opens, never closes, so `PageBody` state
  is not reset by it.
- **KaTeX: script lazy, stylesheet static, render synchronous once
  resident.** The CSS stays a static import — in the lazy chunk it would
  load after `app.css` and flip the cascade against the `.katex-display`
  override, and a CSS-carrying lazy chunk is a mechanism never exercised
  under Electron's `file://`. The block spec stays registered
  synchronously (stored documents must parse on first mount). And once
  the module is loaded `renderInto` paints synchronously, which is
  correctness, not speed: BlockNote exports custom blocks by rendering
  under `flushSync` and cloning the DOM at once, so an always-async
  render would silently blank every equation in HTML/PDF exports.
- **Offline: every emitted `.js`/`.css` must be precached.**
  `RUNTIME_CACHED` in `vite.config.ts` is pinned to `.png` screenshots
  (a chunk that happened to be named `editor-*.js` or `database-*.js`
  used to match the screenshot pattern and would have been dropped from
  the shell — working online, dead offline), and `vellumPWA` now fails
  the build if any script or stylesheet is excluded. Check
  `grep -o 'assets/[^"]*' dist/sw.js` after adding a boundary.
- **Stale tab after a deploy:** a hashed chunk 404s once the new service
  worker evicts the old cache. `main.tsx` listens for `vite:preloadError`,
  fires `vellum:flush-edits` and reloads once (sessionStorage stamp, one
  reload per minute) — the same flush path `beforeunload` uses. It
  ignores the event while a **background warm-up** is in flight
  (`isWarming()` in `warmChunk.ts`) and while `navigator.onLine` is
  false: Vite dispatches the event synchronously inside the import
  chain, so without that guard a transient warm-up failure reloaded the
  tab with no user action.
- **A lazy Editor was tried and reverted.** It would take the entry to
  ~470 KB (140 KB gzip), and a working variant is in the session
  scratchpad from 2026-09-22, but it widened a pre-existing ⌘A race in
  `e2e-ai.mjs` (ProseMirror re-applies its own collapsed selection ~20 ms
  after focus; a test that types and selects within ~50 ms of the click
  loses the selection) from ~4/100 to ~13/50. Re-enable only with that
  step hardened (wait ~100 ms after the click, or retry ⌘A until
  `.bn-formatting-toolbar` appears) — and keep the KaTeX stylesheet in
  the entry.
- QuickSwitcher, PeekModal and LibraryView are deliberately **not**
  split (first-keypress and two-editor registration hazards); Settings,
  Trash, History and the exporters would save ~2% and weren't worth a
  boundary.

### Claude Desktop / Claude Code logging (`mcp/`, 2026-09-28)

Every conversation with Claude can be recorded as **one row of a "Claude"
database** in the owner's workspace. Two pieces, one sign-in, **no backend
change**: both sign in as the user through the app's own Convex Auth
password provider (`auth:signIn` from Node via `ConvexHttpClient`) and
call the ordinary `pages:*` functions, so writes pass the real auth choke
points and the log is a normal database — outside the Vault, since only
the app can produce vault ciphertext.

- `mcp/server.mjs` — a **stdio MCP server** Claude Desktop launches
  (`claude_desktop_config.json`, per machine). Tools in `mcp/lib/tools.mjs`:
  `vellum_log_conversation` (upsert by `conversation_key`),
  `vellum_update_conversation`, `vellum_list_conversations`,
  `vellum_search`, `vellum_list_pages`, `vellum_read_page` (refuses vault
  pages; databases list as rows), `vellum_create_page`, plus a
  `log_this_conversation` prompt. **Claude Desktop has no end-of-chat
  hook**, so desktop logging is instruction-driven (a standing preference
  telling Claude to call the tool); Claude Code is the automatic half.
- `mcp/hook.mjs` — a Claude Code `Stop`/`SessionEnd` hook: re-reads the
  session transcript (`mcp/lib/transcript.mjs`, tool calls and scaffolding
  dropped, oversized sessions elided in the middle) and upserts **one row
  per session id**, skipping the content write when the text is unchanged.
  It always exits 0 — a failing hook must never block Claude.
- `mcp/lib/claudeDb.mjs` — finds the root database titled "Claude" (or
  creates it), keeps its columns by **stable id** (date/device/source/
  project/tags/summary/session; names may be renamed, deleted columns are
  re-added, select options are matched by name and minted with the
  executor's colour cycle), and upserts rows on the Session column.
- `mcp/lib/blocks.mjs` — writes **complete** BlockNote blocks (ids, inline
  runs, `children: []`), unlike the app's partial-block helper, because no
  editor ever mounts to fill them in; `extractText` mirrors the app's cap.
- `mcp/lib/vellum.mjs` — credentials in `~/.config/vellum-mcp/credentials.json`
  (0600; refresh token, never the password). **Refreshes run under a file
  lock and re-read the file first**: Convex Auth rotates refresh tokens
  with reuse detection, and the long-running server and a hook firing at
  the same moment would otherwise invalidate each other's session.
- Deep links: `parseAnchor` now also accepts `#/page/<id>` (no block), so
  the rows' URLs open the page; a block anchor still scrolls and flashes.
- Over stdio **stdout belongs to the protocol** — the server redirects
  `console.log` to stderr and the Convex clients are built with
  `logger: false`. Tests: `tests/mcp.test.ts` (helpers, the database logic
  against an in-memory pages stand-in, and the tools over
  `InMemoryTransport`). Setup runbook: `mcp/README.md`; `mcp/install.sh`
  is the one-line installer for a Mac (clone/update into
  `~/.vellum-claude`, runtime deps only, login, both config files merged
  idempotently, Claude Desktop restarted, the standing instruction on the
  clipboard). Lint globals for `mcp/**` are Node (`eslint.config.mjs`).

### One-off migrations (`convex/migrate.ts`)

`rewriteHostBatch` / `rewriteVersionHostBatch` swap a deployment origin inside
stored `content`, `cover`, `props`, the derived text fields and history
snapshots. `useFileUpload` stores whatever absolute URL `ctx.storage.getUrl()
` returned, so a workspace with uploaded images or covers would strand all of
them when it changes deployment.

Both **must stay `internalMutation`**: they rewrite user data in bulk and must
be unreachable from any client. Driven from the CLI, looping on the returned
cursor. Only changed rows are patched, and those get `updatedAt` +
`contentUpdatedAt` bumped so offline replicas re-pull them.

Two things the 2026-08-04 migration established, worth knowing before trusting
the premise again: the serving URL's last segment is an **internal UUID**, not
the `_storage` id (both survived the import unchanged), and this workspace
turned out to embed **no** file URLs at all — every cover is a `gradient:N`
token — so the rewrite was a 0-row no-op. Check before assuming it's needed:
`grep -c "<old-deployment>" pages/documents.jsonl` in an unzipped export.

### Migrating between deployments

Done once, on 2026-08-04 (dev → prod). The runbook, should it be needed again:

1. Freeze every client — online, signed in, outbox drained. There is no UI for
   this; check `indexedDB.open("vellum-offline")` → `outbox` store count is 0
   in each client's DevTools console (the Mac app has them under View →
   Toggle Developer Tools).
2. `npx convex export --path <zip> --include-file-storage` from the source.
   **Keep this zip** — it and the untouched source deployment are the rollback.
3. `npx convex import <zip> --prod --replace-all -y`. `--replace-all` clears the
   destination first, so scratch data doesn't need separate cleanup.
4. **Gate before anything irreversible:** row counts match, a known page keeps
   its `_id` *and* `updatedAt`, and a known storage id still serves its exact
   byte count. Convex preserved all of these, but verify rather than assume.
5. Run the rewrite mutations above.
6. Auth: the imported `authAccounts` row carries a self-contained scrypt hash,
   so **the same password keeps working and the account need not be recreated**
   — which also keeps Touch ID enrollment valid. Do clear `authSessions`,
   `authRefreshTokens`, `authVerifiers`, `authVerificationCodes` and
   `authRateLimits`, which are signed by / scoped to the source deployment:
   `: > empty.jsonl` then, per table,
   `npx convex import --table <t> --replace -y --format jsonLines empty.jsonl --prod`.
7. Verify on the **hosted** app, not a local build: full tree, trash, database
   property definitions, history, search hits, and images loading from the new
   host.

### Search

`pages.search` and the replica's `useSearch` both build contextual snippets
with `makeSnippet` (`convex/lib/snippet.ts`) — shared for the same reason as
`extractPageLinks`. The snippet is plain text; `QuickSwitcher` wraps matches
in `<mark>` client-side rather than accepting HTML from the server.

### Command palette

`QuickSwitcher.tsx` (⌘K) mixes page search/create with an Actions section
(new page/database, theme toggle, open trash, new-from-template). Actions are
plain rows with a `run()` callback.

### Library (2026-08-08)

Notion-style workspace index at the sidebar's "Library" entry
(`LibraryView.tsx`, `src/lib/library.ts`): tabs Recents / Favorites /
Private / Templates over one table (name, source = parent or "Private",
last edited, last visited). Vault pages (root included) never appear.

- Routes through the ordinary nav with the **sentinel id `__library`**
  (`LIBRARY_ID`), so tabs/history/⌘-nav work unchanged. Anything treating
  `pageId` as a real page must check `isLibraryId` — App.tsx guards the
  disappeared-page fallback and ⌘D; TabBar/TopBar special-case the title.
- **"Last visited" is per-device** (`src/lib/visits.ts`, localStorage,
  capped): recorded on arrival *and on departure* via the App effect's
  cleanup — arrival-only made rows edited while you sat on the page
  outrank the page itself. LibraryView re-snapshots the map in a mount
  effect because that cleanup runs *after* the view's first render.
  `visits.ts` subscribes to `vellum:id-remapped` (the store.remapId
  invariant: temp ids hide everywhere).
- Recents falls back to `updatedAt` for never-visited pages so a fresh
  device isn't empty; unvisited rows show "—".
- Tested by `scripts/e2e-library.mjs`, the library block in
  `e2e-guide-organizing.mjs` (the organizing guide documents it), and
  `tests/library.test.ts`.

### AI (2026-08-07, model + chat panel 2026-08-08)

Three Notion-AI-style features over one model provider (OpenRouter).

**Setup.** The key is a Convex environment variable — *never* a `VITE_*` one.
Vite inlines those into the client bundle, and Vellum ships as a web app and
an Electron bundle, so the key would be readable in DevTools:

```
npx convex env set OPENROUTER_API_KEY "sk-or-v1-…"          # dev
npx convex env set OPENROUTER_API_KEY "sk-or-v1-…" --prod   # live
```

**The model is an env var, and the guardrail must agree.** `OPENROUTER_MODEL`
(Convex env) selects the slug; `DEFAULT_MODEL` in `convex/lib/openrouter.ts`
is only the fallback. The key also carries an OpenRouter **guardrail** with a
model allowlist, and **the two are a matched pair** — asking for a slug the
guardrail doesn't permit 404s every call. This took AI down twice while the
slug lived in code, which is why it moved to an env var: switching models is
now `npx convex env set OPENROUTER_MODEL <slug> --prod`, no deploy. A `:free`
suffix is part of the slug's identity; free and paid variants are separately
allowlisted strings.

Current: `google/gemini-2.5-flash` on prod (since 2026-08-16, when the
workspace agent moved off `flash-lite`; check with `npx convex env get
OPENROUTER_MODEL --prod` rather than trusting this line). `DEFAULT_MODEL`
was moved to the same slug on 2026-09-22 — the guardrail had stopped
allowing `flash-lite`, so the old fallback (and the dev deployment, whose
env var was never updated) 404ed every call; the guardrail must allowlist
whichever slug is actually in force, fallback included. Measured
against prod on 2026-08-08 *on flash-lite*, a short grammar fix took
**~2.5-5s end-to-end** (~2s of that is `npx convex run` overhead), against
**26-40s** on `nemotron-3-super:free`. The free tier's queue, not model size,
was the bottleneck all along — swapping Ultra for Super on the free tier
changed nothing.

**Guardrail PII redaction rewrites text before the model ever sees it.**
OpenRouter guardrails have a *Sensitive Info* section that redacts matched
spans **on the way in**, replacing them with placeholders. It is not a model
or provider behaviour — verified across both Google endpoints — so no code
change can work around it.

- **`person-name` must stay off.** With it on, "Michael sent it to Sarah"
  comes back as "[PERSON_NAME] sent it to [PERSON_NAME]". In a notes app,
  whose content *is* largely names, that is silent data corruption.
- **`us-ssn` and `credit-card` are deliberately left on** (decided
  2026-08-08). Those genuinely should not reach a third-party model, and
  they are rare in prose.

The cost of keeping those two: a rewrite of text containing one comes back
carrying the placeholder — "card 4111 1111 1111 1111" → "card
[CREDIT_CARD]" — so accepting **Replace selection** would overwrite the real
number. `AiMenu`'s preview card shows the result before anything is applied,
so it is visible rather than silent — and since 2026-09-22 **Replace
selection is disabled** whenever the result gained a `[LIKE_THIS]`
placeholder the selection did not contain (`gainedPlaceholder` in
`AiMenu.tsx`, with a note explaining why; Insert below stays enabled because
it only adds). Mock mode mirrors the redaction for card-like digit runs so
`e2e-ai.mjs` exercises the guard. Generating paths (AI columns, chat) only
ever *create* values, so nothing is lost there.

`OPENROUTER_PROVIDER` optionally pins upstream providers (comma-separated,
`allow_fallbacks: false`). Unset by default. It exists because OpenRouter
load-balances one model across providers that need not behave identically —
it was added while chasing the redaction above, which turned out to be the
guardrail rather than a provider.

Gemini is not a reasoning model by default, unlike Nemotron, so responses no
longer spend most of their token budget deliberating. `chat()` still returns
only `content` and ignores any `reasoning` fields, which keeps a future
reasoning model from leaking its scratchpad into the UI.

**Every provider round-trip logs one line** (`logCall` in `openrouter.ts`,
2026-09-22): `[ai] openrouter <model> status=<n|timeout|network> <ms>ms
attempt=<n>`, `warn`-level when slow (≥10 s), failed or timed out — so
`npx convex logs --prod` can answer "was that 28-second reply the model, a
retry, or a timeout?", which the log stream's own output cannot (it carries
no function durations). Never logs prompt or completion text.

**Spend is recorded for every account, the owner included** (2026-09-22).
The owner is exempt from both caps, not from the ledger — Settings › Account
shows "AI this month: N calls · $X" via `account.me`, and `aiSpend` skips
owner rows when summing the shared pool (`tests/isolation.test.ts` pins
that, or one busy owner month would lock every other account out).

Free-tier limits were 20 req/min and 1,000/day. `chat()` retries 429 and 5xx
three times with exponential backoff, honours `Retry-After`, and does *not*
retry other 4xx (a bad key or a guardrail miss will never succeed, and
retrying just burns the minute budget).

**The three features** (all in `convex/ai.ts`):

- `transform` — the writing assistant. Takes raw text, not a page id: the
  editor operates on a live selection that may not be persisted, and the
  result is applied client-side so the user can discard it. UI is
  `AiMenu.tsx`, a portalled overlay (same technique as `CodeCopyOverlay` /
  `BlockAnchorOverlay` — BlockNote's own chrome is fragile to extend).
  Opens on ⌘J or `/Ask AI`. Results are parsed with
  `tryParseMarkdownToBlocks` so a bulleted answer lands as real blocks.
- `fillProperty` — Notion's AI database properties. `dbProp.type === "ai"`
  with `aiKind` (summary / keyTopics / sentiment / actionItems / custom) and
  `aiPrompt`. Unlike rollup/formula the value **is stored**: each fill is a
  paid round-trip, so it must never re-run on render. Generation is per row,
  on demand, from a button in `AiCell` (`database/Cell.tsx`), and writes
  through the normal `setRowProp` so it syncs through the outbox.
- `ask` — one-shot workspace Q&A with citations. Retrieval uses the
  **existing `search` index**, not embeddings: it is already maintained on
  every write, needs no backfill, and a personal workspace is small enough
  that keyword recall suffices. Swapping in a vector index only changes
  `_retrieve`.
- `converse` + `deckOutline` — the docked chat panel (`AiChatPanel.tsx`),
  opened by the floating bottom-right bubble (`AiLauncher.tsx`) or ⌘⇧J.
  The bubble is the *discoverable* entry point and hides while the panel is
  open; there is deliberately no sidebar row, matching Notion. `converse` is multi-turn and optionally grounded in
  the open page (the composer's context chip) and/or workspace retrieval.
  History is folded into one labelled transcript because the provider takes
  a flat message list. `deckOutline` returns Markdown the panel maps onto
  heading/bullet blocks in a brand-new page.

  The panel is a **sibling of `.main-col`** in `.app`'s flex row, so it
  narrows the page instead of covering it. It replaced an earlier
  `AskAiModal` — the panel does everything the modal did and holds a
  conversation, and two surfaces for one task was clutter. `ask` is kept
  because it is the cheaper primitive and still has tests.

  "Personalize" stores custom instructions in `localStorage`
  (`vellum:ai-persona`) and passes them as `persona`, injected into the
  system prompt. Deliberately not in the schema: it is a per-device
  preference, not workspace data.

**Vault.** AI is absent inside the vault, not merely disabled. `aiAllowed`
in `Editor.tsx` gates the client, `fillProperty` refuses `vault` rows
server-side, and `_retrieve` filters them from Q&A. Vault content is
ciphertext the server cannot read anyway — the guards keep the *shape* of the
guarantee honest rather than relying on that accident.

**Availability.** `useAi().available` is false while offline and true with
deterministic stubs in mock mode (like `useLinkPreview`), so demo mode and
e2e specs exercise the menus without a key or a network call. Every AI call
is a live round-trip, so there is nothing meaningful to queue in the outbox —
the affordances hide themselves rather than failing on click.

**Shortcuts collide if you're careless.** ⌘J (selection menu, `Editor.tsx`)
and ⌘⇧J (chat panel, `App.tsx`) — the editor handler *must* test `!e.shiftKey`,
because `"J".toLowerCase() === "j"` and `preventDefault()` doesn't stop
propagation, so ⌘⇧J would otherwise open both surfaces at once.

**Workspace agent (2026-08-12, docs/ai-agent-design.md).** The chat
panel's send path now goes through **`ai.agent`**, not `converse`
(`converse` remains for API compatibility and its tests). The agent runs
a bounded read-tool loop server-side — `search`/`read` via a
prompt-engineered JSON protocol, ≤4 metered calls, no provider function
calling (guardrail/model support uncertain) — and may return a
**plan**: createPage / createDatabase / addRow / appendToPage, plus
(2026-09-22) **replaceText** — the one edit: it swaps exactly one
existing block, anchored on that block's text copied verbatim from a
`read`, shown as a −/+ diff on the card before Apply, undoable from page
history; the executor refuses zero or several matches. The agent sees
pages ONE LINE PER BLOCK (`blockLines`) and matching is whitespace-
normalized — fed the space-joined `contentText` blob, the model anchored
on text spanning two blocks and every edit was refused (prod, 2026-09-23).
All validated by
`convex/lib/agentPlan.ts`. Move and delete stay unrepresentable in the
vocabulary (the replacement must be non-empty), not merely hidden. The panel
renders a plan as an Apply/Dismiss card; **Apply executes client-side
through the ordinary mutations** (`src/lib/agentPlan.ts` executor +
`src/lib/markdownBlocks.ts`, which `makeDeck` also uses), so writes are
replica-instant, outbox-synced, and pass Phase 1/2 auth at the real
choke points. Sharp edges the executor owns: column-name→id resolution
(case-insensitive, unknown names skipped), select-option minting,
`vellum:flush-edits` before appends, and repainting a mounted editor via
`getActiveEditorFor`. `_rowForRead` (read-scoped, viewer-role allowed)
grounds the agent and converse's context chip; `_rowForFill` stays
stricter because fills write back. `useGetDoc` on the DataApi is the
executor's imperative replica read. Mock mode returns a canned plan for
creation-shaped asks ("create/make/set up/build") so e2e can apply it.

**Streaming, saved chats, fast model, fill-all (2026-09-23).**

- **Streaming.** A Convex action can't push to the client, so the agent
  reports progress into an **`aiStreams`** row keyed by a client-minted id
  (`agentWithProgress` in `src/data/aiRemote.ts` mints it and watches
  `aiStreams.get` via `watchQuery` — offline mode has no ConvexProvider).
  `streamWriter` in `ai.ts` writes a status line per tool round
  ("Searching your workspace…") and then the reply as it arrives:
  `chat()` streams SSE when given `onDelta`, and `partialReply`
  (`convex/lib/agentPlan.ts`) decodes the `reply` string out of the
  still-incomplete protocol JSON. Writes are serialized with a 150 ms gap
  (a few dozen tiny mutations per reply, not one per token), bound to the
  owner (a foreign row under the same id is left alone), and the row is
  deleted when the action ends — the return value is the final answer.
  Metering is unchanged: the last SSE event carries `usage.cost`.
  Verified against the real provider on dev: the row showed a status,
  then 229 of 496 characters mid-call, then nothing.
- **Saved chats.** **`aiThreads`** — one document per thread, messages
  inline (capped at 60 and ~800 KB in `aiThreads.save`), owner-only and
  never shared (a chat can quote anything its owner reads). Server-only
  like comments; exposed as `useAi().threads`. The panel reopens the most
  recent thread on mount, saves after every settled change through a
  serialized chain (so the first save's id is known before the next), and
  the title button opens the history menu. Mock mode keeps threads in
  localStorage (`vellum:mock-ai-threads`).
- **`OPENROUTER_MODEL_FAST`** (optional Convex env var): selection
  rewrites, AI-column fills and the web guard use it; chat, Q&A and
  planning stay on `OPENROUTER_MODEL`. Unset = same model everywhere. It
  must be on the guardrail allowlist like any slug.
- **Fill all.** The AI column's property menu has "Fill N empty rows"
  (visible rows only, never overwrites a value, two at a time, stops at
  the first failure — usually the monthly budget).
- **Account wipe bug fixed alongside:** `_wipeUserContent` ended the
  chain as soon as the files phase finished (it tested the phase it had
  just *advanced to*), so the traces phase — web audit rows, AI usage,
  and now saved chats — never ran for a deleted account. `done` now
  requires a pass that ran traces; `tests/aiThreads.test.ts` pins it.
- Semantic (vector) retrieval was considered and **deliberately skipped**
  (2026-09-23): it would send every page's text to OpenRouter on every
  edit, not just when AI is used; revisit when the workspace is large.

**Web access (2026-08-12, opt-in).** The composer's globe toggle (off by
default, per-device `vellum:ai-web`) adds two more agent tools:
`fetchUrl` (free — fetches one page's text server-side, same pattern as
`linkPreview.fetchMeta`) and `webSearch`, which appears only when
**`TAVILY_API_KEY`** is set (Convex env var, never `VITE_*`). Tavily
was chosen deliberately — free 1,000 credits/month, no card; Brave now
gates its $5/month credit behind a mandatory card, Google's Custom Search
API is closed to new customers and dies 2027-01-01, and DuckDuckGo has
no official search API at all. Brave/Google adapters with a
random-pick-and-failover policy existed for one commit (205593a) —
resurrect from git history if a second engine is ever wanted. **Privacy
(from Tavily's own policy, 2026-08-12): query text is retained while
the account exists, may improve their service, may be shared with
third-party indexes** — only model-composed query strings ever go
there, never page content wholesale, and only with the globe on. ≤3 web
ops per request (`MAX_WEB_OPS`); web citations ride `AskSource.url` and
render as open-in-tab chips. **Every outgoing web op passes a guard
model first** (`webOpAllowed`, decided 2026-08-12): an independent
metered call that sees ONLY the query/URL string — never the
conversation, so chat jailbreaks and page-smuggled text can't reach the
verdict — blocking illegal/explicit/harassment lookups while explicitly
allowing medical/legal/news topics. Fail-closed: an errored or
unparseable verdict declines the op, and the model is told not to
rephrase-and-retry. `tests/websearch.test.ts`
covers the policy; the vault guarantee is untouched (web tools add
outbound reads, no new access to workspace data).

**Tests.** `tests/ai.test.ts` (18) stubs `fetch` and covers the guards —
auth, the vault, empty/oversized input, error translation, env-driven model
selection, and that only `content` is ever returned. `scripts/e2e-ai.mjs`
(61 checks) clicks every surface in mock mode: the selection menu, writing
from a blank line, the redaction guard on Replace, a diffed replaceText edit
applied through the panel, AI database columns, the floating launcher's position and
show/hide, and the panel's multi-turn history, context chip and persona
persistence.
`VITE_MOCK_CONVEX=1 npx vite --port 5241 & E2E_URL=http://localhost:5241 node scripts/e2e-ai.mjs`

## Commands

- `npm run dev` — convex + vite + electron. `npm run dev:web` — no electron.
- `npx vitest run` — all tests: Convex function tests (`tests/pages.test.ts`,
  convex-test), pure-helper tests (`tests/linkMeta.test.ts`,
  `tests/snippet.test.ts`, `tests/dbviews.test.ts`, `tests/publicUrl.test.ts`)
  and offline-layer unit/integration tests (`tests/offline/`). New
  `convex/*.ts` modules must be added to the `import.meta.glob` list in
  `tests/pages.test.ts` or convex-test can't resolve them.
- `npm run build` — typecheck + vite build.
- `npm run typecheck` / `npm test` / `npm run lint` / `npm run e2e` (added
  2026-09-22) — the four gates CI runs, kept as npm scripts so local and CI
  can't drift. `lint` is `eslint .` over `eslint.config.mjs` (flat config;
  read its header before "tidying" it — the react-hooks preset is off and
  `exhaustive-deps` is a warning on purpose). Errors fail CI, warnings don't.
  `e2e` is `scripts/run-e2e.mjs`: every `scripts/e2e*.mjs` except
  `e2e-offline` (needs a real deployment + password) and `e2e-pwa` (needs a
  built preview), run to completion with a PASS/FAIL table, exit 1 on any
  failure; pass suite names to run a subset.
- **CI is `.github/workflows/ci.yml`** (2026-09-22): a `check` job
  (typecheck, unit tests, lint, `npm audit --omit=dev --audit-level=high`,
  build) and an `e2e` job (mock-mode suites on :5199, then a build +
  `vite preview` on :5197 for `e2e-pwa`). It **verifies, never ships** —
  no secrets, `permissions: contents: read`, and the whole `e2e` job runs
  under `VITE_MOCK_CONVEX=1` so no browser in CI ever opens a socket to
  prod. Deploying stays Vercel's job. The audit step hits the registry
  live, so a new advisory can turn `main` red without a code change — that
  is the intended gate. The suites had never run on Linux before this
  landed: every hard-coded `Meta` chord (the four `e2e-guide-*` `MOD`
  constants and ten literal `"Meta+k"`/`"Meta+,"`/`"Meta+Shift+J"`
  presses) is now platform-aware like `e2e.mjs:122` — keep new chords
  that way. The first run on ubuntu (2026-09-22, run 35706401003) was
  green without a triage pass: `check` in ~1 min, `e2e` in ~9 min.
- `node scripts/e2e*.mjs` — Playwright UI suites against a mock-mode vite
  server on port 5199 (`VITE_MOCK_CONVEX=1 npx vite --port 5199`), e.g.
  `e2e-embeds.mjs` (embed block + export menu) and `e2e-dbfeatures.mjs`
  (date ranges, timeline, formulas). They all navigate to `${BASE}/app.html`
  — the server root is the landing page.
  The scripts default to `/opt/pw-browsers/chromium`; set `CHROMIUM_PATH` if
  your Playwright browsers live elsewhere. On this machine the binary is
  `~/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google
  Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing` (note:
  not `Chromium.app` — newer Playwright ships Chrome for Testing). The
  revision follows the `playwright` version (1243 ↔ 1.63); after a bump,
  `node -e "console.log(require('playwright').chromium.executablePath())"`
  prints the right path.
- `node scripts/e2e-vault.mjs` — the E2E-encrypted Vault (same mock server):
  setup, the no-plaintext-at-rest assertion against `vellum:mockdb`,
  lock/unlock, ⌘K exclusion, reload-relocks, and image-paste compression.
- `node scripts/e2e-landing.mjs` — the landing page at `/` (same mock server):
  structure, images, CTA hrefs, the `vellum:hasSession` copy flip, and
  click-through to `/app`. Takes `E2E_URL`, and accepts either the workspace or
  the login screen on arrival, so it doubles as a post-deploy smoke test.
- `node scripts/e2e-help.mjs` — the Help Center at `/help` (same mock server,
  and it also works against a built preview or `E2E_URL`): index ↔ article
  parity, hash routing, search, links back to `/app`.
- `node scripts/e2e-guide-{basics,writing,organizing,databases,sharing}.mjs` —
  the five suites that assert the *content* of the help guides against the
  real UI (mock server; they were written before the guides, not after).
- `node scripts/e2e-pwa.mjs` — service worker + manifest. Needs a **built**
  app over http (`npm run build && npx vite preview --port 5197`), since the
  worker only registers in PROD builds.
- `node scripts/capture-landing.mjs` — regenerates the committed landing
  screenshots. Same mock server on 5199. Run on demand, commit the output.
- `node scripts/electron-pdf-smoke.mjs` — launches the real desktop app,
  stubs the save dialog and invokes the `vellum:export-pdf` handler. Needs
  `npm run build` first.
- `node scripts/electron-smoke.mjs` — boots the desktop app and **types
  into the open page**. It therefore needs a **mock-mode dist**
  (`VITE_MOCK_CONVEX=1 npx vite build`) and refuses a production one
  (it greps the entry chunk for a `.convex.cloud` URL). Learned the hard
  way on 2026-09-21: run against a production build it typed "Hello from
  Electron" into the signed-in workspace's replica and left the edit
  queued in the real outbox, where the next sign-in would have replayed
  it to prod. **Both smokes now run the app on a throwaway profile**:
  they set `VELLUM_SMOKE_PROFILE` to a temp dir and `electron/main.cjs`
  calls `app.setPath("userData", …)` before `ready`, so the user's
  replica, outbox and Touch ID file are never opened by a test. Keep that
  env var wired through any new Electron-driving script.
- **The Mac app tells you when it is stale** (2026-09-22): five seconds
  after launch `UpdateBanner.tsx` compares `__VELLUM_BUILD__` with the
  hosted `/build.json` and, if they differ, shows the rebuild runbook above
  the tab bar (dismiss is remembered per hosted build). It exists because
  the installed app silently lacked the AI plan card for five weeks. The
  runbook must start with `git pull --ff-only` + `npm install` (2026-12-17):
  the build id is the local checkout's HEAD, so `npm run dist` on an
  un-pulled checkout rebuilt the same stale app and the banner stayed. Verify
  a change to it with a scratch Playwright-Electron script that
  `route()`s `**/build.json` to a fake sha — no deploy needed.
- **Anything that launches Electron must drop `ELECTRON_RUN_AS_NODE`**: IDE
  terminals (VS Code/Cursor) export it, and it silently makes the Electron
  binary start as plain Node — `require("electron")` returns a path string,
  so every API is `undefined`, and Playwright just says "Process failed to
  launch!". Both smoke scripts strip it.
- `node scripts/e2e-offline.mjs` — offline-sync e2e against a real (non-mock)
  deployment; defaults to whatever `.env.local` names, i.e. dev (vite on port
  5201, no mock flag; push functions first with `npx convex dev --once`).
  Sign-in is required: pass the owner's password as `VELLUM_E2E_PASSWORD`.
- `npx vitest run` is clean with no path filter. It used to report one
  failing *file*, the stale `_to_delete/pages.test.ts` scratch copy whose
  `./_generated/api` import can't resolve; `test.exclude` in
  `vite.config.ts` now skips that folder, so a red run means a real
  failure again (2026-08-13 — every fresh audit had been re-reporting it).

### Convex CLI gotchas

- **`npx convex env list` prints secret values in full**, and multi-line values
  (like `JWT_PRIVATE_KEY`) survive a single-line `grep -v` filter. Print names
  only — `| grep -oE '^[A-Z_]+='` — or you will leak a key into a transcript.
- **Set multi-line secrets with `--from-file`**, never by shell interpolation:
  `npx convex env set JWT_PRIVATE_KEY --from-file key.pem --prod`. It preserves
  PKCS8 newlines byte-exactly (verified by hash), so the dashboard paste that's
  usually recommended isn't necessary.
- **`npx convex deploy` prompts for confirmation** and refuses to run in a
  non-interactive terminal. Piping `y` doesn't help — it checks for a TTY. Wrap
  it: `expect -c 'spawn npx convex deploy; expect -re "push your code.*"; send
  "y\r"; expect eof'`.
- A project has one **default** production deployment; `deployment create
  --default` fails while another holds the slot, and there is no promote
  command. Delete the incumbent from its dashboard settings page first.

### Where the real data lives

**Prod is the system of record; dev holds a frozen pre-migration copy.**
Anything that writes to *either* should still create uniquely-named pages and
delete them afterwards — `e2e-offline.mjs` does this in its `finally` block —
because dev is the rollback artefact and prod is live.

Two verifications proved worthless during this work, both for the same reason:
`vite preview` and a local `vite build` don't reproduce production. Vercel's
`cleanUrls` broke the service worker's offline shell, and `convex deploy`
overrode a `VITE_*` variable — each passed locally and failed once deployed.
**Verify hosted behaviour against the hosted site**, not a local build. Both
new suites take `E2E_URL` for exactly this:
`E2E_URL=https://vellum-gilt.vercel.app node scripts/e2e-pwa.mjs`.
