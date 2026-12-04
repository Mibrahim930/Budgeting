# Handoff: Budgeting (paycheck planner)

Written 2026-12-03 by the outgoing session for the session taking over. Everything here was true when written; facts that can drift (deployments, branch heads) say how to re-check them. **No secrets are in this file and none should be added.**

## 1. Start here (about a minute)

**What it is.** A small web app that helps one person (the owner) and a few invited friends plan each paycheck. Home is one "paycheck sheet" for the next paycheck: before any tap it shows the payday, the amount, the bills due before the following payday (an amber card) and what is "left to spend", all as a preview that saves nothing. One button, "Plan this paycheck", saves it as a plan on the same screen; items (savings, card payments, one-off things with an optional day) are added from one row underneath, and the figures update as the person types. When money really moves, a separate "Check off" mode on the same sheet ticks items off, which records the real transactions, with a sentence saying what each tick did and an Undo. Planning itself never moves money. Money is stored as integer cents; every user sees only their own data.

The redesign that produced the sheet is specified in `docs/paycheck-sheet/`: `spec.md` (screens, exact wording, behaviour rules, glossary), `build-plan.md` (the six milestones it was built in) and `amendments.md` (binding fixes from the design review; an amendment wins over the spec and the plan).

**Live site.** https://budgeting-production-e9dd.up.railway.app (Railway, project "Budget"). Sign-up is invite-only; the first account became the admin.

**Repo.** https://github.com/Mibrahim930/Budgeting

| Branch | Role |
| --- | --- |
| `main` | Source of truth. Everything is merged here. |
| `claude/vibrant-galileo-bo0ndu` | The branch **Railway deploys**. CI fast-forwards it to `main` after a green run (see section 4). Do not commit to it by hand. |
| `claude/calendar`, `claude/calm-ui` | Merged feature branches, safe to ignore or delete. |
| `claude/paycheck-sheet` | The paycheck sheet redesign (`docs/paycheck-sheet/`). Check `git log origin/main` to see whether it has been merged. |

At the time of writing `main` and the Railway branch were both at `41dedfd`, and Railway's newest deployment (status SUCCESS) was built from that commit, so the live site matches the code.

**Health checks to run first** (from a clone, after `npm ci`):

```sh
npm run check && npm run lint && npm test          # 515 unit tests at last count
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test   # 17 browser tests; never run `playwright install`
curl -s https://budgeting-production-e9dd.up.railway.app/healthz   # "ok" (see section 6 about network access)
```

For a local run: `npm run setup` (writes `.env` with generated secrets) then `npm run dev`.

## 2. The owner and how they work

**What they asked for, in their words, roughly:** a budgeting app for themselves and maybe friends; an account holding current financial status (savings, debts, income); a planner to "see where my money will go before my paycheck comes", for example $1,000 paid Friday, $250 in savings, a $300 credit-card balance and a $100 gym membership due the day after. Later: a calendar of recurring charges, and charges "automatically added to a new plan if the date comes before the next paycheck".

**Decisions already made (do not re-litigate):**
- The monthly envelope budget from the first version was replaced entirely by paycheck planning (it is archived in `docs/archive/`).
- **The plan is created from a preview on home.** Home always shows the next paycheck as a draft (the payday the pay schedule offers, its usual amount and the bills due in its window), written nowhere until the person taps "Plan this paycheck". The owner creates each plan themselves; the app does **not** auto-draft or auto-save paychecks (they declined that). The pay schedule only predicts paydays; the amount and dates can be changed per paycheck.
- **Which paycheck leads home** is decided by two pure functions: `paydayToPlan` (which payday to offer, including a late "You were paid ..." one and a one-tap alternative) and `pickHomeView` (the current plan, a plan ahead, or the offered draft, with the next one taking over 2 days before its payday). Spec sections 5.2 to 5.4 have the rules and checked tables.
- **Whatever is not planned is "left to spend"** and stays in checking. There is nothing to allocate to zero, no "Spending money" item to create, and no "Every dollar has a job". Over-planning shows "Over by $X".
- **Checking off is a separate mode.** Plan mode has no checkboxes. "Check off n/m" switches the same sheet to a checklist where only the box toggles; a tick creates the real transaction (a transfer or an expense, or nothing for money that stays in checking), says what it did, and offers Undo; unticking removes it. Once "Paycheck received" is ticked, the paycheck amount and payday are locked until it is unticked.
- **Bills and plans (spec 5.5, amendments A1 and A14).** A new plan includes every bill due in its window (payday up to, not including, the next payday) that is in no plan. Creating or editing a bill adds its due dates only to plans that are not fully checked off and whose window has not ended. A bill edit changes a planned item's name or amount only while the item still shows the bill's previous name or amount, so a figure typed into a plan survives. Changing a plan's payday or next payday removes its unchecked bill items that fall outside the new window and adds bills the new window covers, and the sheet says what moved. Stopping or deleting a bill removes it only from plans whose window has not ended; past paychecks keep it. Checked-off items are never changed, and a bill occurrence is in at most one plan.
- **One word per thing** (spec section 2): paycheck, payday, plan, item, bill, due, left to spend, Done / Paid / Received. Ledger words ("allocate", "line", "tick", "charge" as a noun) stay out of the planning screens; code names (`paycheck_line`, `confirmLine`) did not change.
- **No schema migration** was needed for the redesign; `paycheck_line.due_date` is also used for the optional day of a one-off item, so a bill item is identified by `kind = 'bill'`, not by `bill_id`.
- Ledger, CSV/OFX import, rules, reconciliation, reports and SimpleFIN bank sync exist but the owner chose to start with **manually typed balances and no bank connection**.
- Navigation: the phone tab bar is Plan, Bills, Calendar, More; More holds All paychecks, Balances, Pay schedule, Settings, Invites (admin) and, under "Advanced", Transactions, Import, Rules, Reports, Categories. The desktop header shows Plan, Bills, Calendar, Balances, Settings, Invites (admin) and a "More" menu with the Advanced five. First-run setup (`/welcome`) asks for the next payday, the pay and the regular bills; balances are optional.
- Visual direction: "Calm, revised" (indigo accent, Plus Jakarta Sans, tab bar), live since PR #3; the sheet keeps its tokens and adds the amber `bg-warning-tint` / `text-warning-ink` bills card. Design canvas: https://claude.ai/artifact/1wARCbV9WJyVane5RTpnuF (five directions; the chosen one is the bottom row "5b"). It is a separate artifact: read it with the Artifact tool's `read` action; its files are not in this repo.

**Working preferences the owner stated:**
- **An Opus 5.5 agent should do the implementation; the orchestrating session plans, verifies and ships.** Hand each milestone to an agent (`model: "opus"`) with a precise brief, then verify yourself (run the suite, read the risky code, look at screenshots) before committing.
- **Push after every task.**
- Anything that reaches production goes **branch -> PR -> merge once CI is green**. The owner pre-authorized merging on green CI for features they asked for. `main` deploys to the live site, so do not push unreviewed work to it.
- Short answers, direct links when they ask for a link, and plain step-by-step instructions for anything they must do in a dashboard. They do account sign-ups and dashboard clicks themselves.
- Never ask them to paste a secret into chat, and never write one into a file, a commit or a PR.

## 3. Architecture map

Stack: SvelteKit 2, Svelte 5 (runes), TypeScript, Tailwind v4 (tokens in `src/app.css`), SQLite through Drizzle ORM and better-sqlite3, Better Auth (email + password, passkeys, invite-only sign-up), Vitest, Playwright.

- `src/lib/server/db/schema.ts` is the data model; migrations live in `src/lib/server/db/migrations/` (`npm run db:generate`; they are applied automatically when the app opens the database).
- `src/lib/server/repo/` holds all data access. **Every query is scoped by `userId`**:
  - `paychecks.ts`: plans and their items (`paycheck_line`), check off and undo (`confirmLine` and `confirmIncome` return a description of what they recorded; `unconfirmLine` and `unconfirmIncome` reverse it), projected balances, `listPaychecks`; `updatePaycheck` keeps bill items in step with the plan's dates and returns what moved; `pickHomeView` (pure: which plan or draft leads home, and the "Other paychecks" rows; `PLAN_LEAD_DAYS = 2`), `pickCurrentPlan` (pure: the plan the reports page uses), `suggestNextPaycheck`, `draftPaycheck` (the not-yet-planned paycheck on home, writing nothing) and `billsDueBeforePayday` (the "also due before this paycheck arrives" list). The old `pickHomePaycheck` is gone.
  - `bills.ts` (`billsDueBetween` returns each occurrence with the plan it is in), `bill-sync.ts` (`syncBillIntoPlans`: the rules in section 2), `calendar.ts` (bills and dated one-off items by day), `plan-matching.ts` (link synced transactions to items), `reports.ts`, `accounts.ts`, `transactions.ts`, `pay-schedule.ts`, `categories.ts`, `invites.ts`, `backup.ts`.
- `src/lib/server/paycheck-actions.ts` holds the form actions shared by `/` and `/paychecks/[id]` (`startPlan`, `updatePaycheck`, `deletePaycheck`, `addLine`, `updateLine`, `removeLine`, `addBill`, the check-off actions and their undo); `bill-actions.ts` adds a bill from the quick form and reports where it landed (`addBillFromForm`, `defaultBillAccountId`, `stopBill`); `onboarding.ts` is first-run setup.
- `src/lib/planner/` is pure, browser-safe logic with table-driven tests: `occurrences.ts` (when a bill is due), `payday.ts` (`nextPayday`, `paydayOnOrBefore`, `paydayToPlan`: which payday to offer), `plan-math.ts` (`planSplit`: bills, planned and left to spend, computed in the browser while typing; projections), `describe.ts` (every sentence the sheet says: `dayLabelFor` adds the year when it is not this year, `paydayHeadline`, `describeConfirm`, `describeBillAdded`, `describeBillSaved`).
- `src/lib/nav.ts` picks the highlighted navigation link (the longest match, so `/settings/pay` lights "Pay schedule" and not also "Settings").
- `src/routes/(app)/` is the signed-in app: `/` (the paycheck sheet; `/?plan=<date>&next=<date>` shows the draft for another payday), `paychecks` (All paychecks), `paychecks/[id]` (the same sheet for any plan), `paychecks/new` (no form any more: it redirects to `/?plan=...` so old links work), `bills`, `bills/[id]`, `calendar`, `reports`, `accounts` (titled "Balances"), `transactions`, `import`, `rules`, `categories`, `settings` (with `settings/pay` and `settings/bank`), `admin/invites` (also the backup download), `welcome` (first-run setup; the tab bar is not drawn there, and `/`, `/bills`, `/calendar` and `/paychecks*` redirect to it until setup is done).
- Components are in `src/lib/components/`. The sheet is `PlanSheet.svelte` (draft or plan, its "Edit dates or note" and "Different dates?" sections), with `SummaryBar.svelte` (the pinned amount and "left to spend"), `DueBills.svelte` (the amber "Due before your next payday" card), `PlanItemRow.svelte` (an item row and its editor), `AddRow.svelte` ("Add to plan": chips, "What's it for?", "How much?", optional day via `DayChips.svelte`), `CheckOffList.svelte` (Check off mode) and `ProjectedBalances.svelte` ("After this plan"). `QuickBillForm.svelte` is the three-field bill form used on the sheet, `/bills`, the calendar; `BillForm.svelte` is the full form on a bill's own page. `TabBar.svelte` is the phone navigation. `save-in-place.ts` holds the helpers that keep a save on the sheet from moving focus or hiding a button under the tab bar.
- Conventions: dates are `YYYY-MM-DD` strings (helpers in `src/lib/month.ts`, never local-time `Date` parsing); amounts are integer cents (`src/lib/money.ts`); validation errors are `ValidationError` from `repo/transactions.ts`; form parsers are in `src/lib/server/forms.ts`.
- Tests: Vitest files sit next to the code; `src/lib/server/testing/setup.ts` builds an in-memory database. Playwright specs are in `e2e/` and **share one server and database**, run in a fixed order: project `app` (auth, backup, categories, import, onboarding, planner, pwa) then project `calendar`. A test that adds data can change what a later test sees.
- Gotchas worth knowing: e2e starts the app with `DISABLE_AUTH_RATE_LIMIT=1` and `DISABLE_SYNC_SCHEDULER=1`. The sheet's on-screen strings come from the spec and tests assert them, along with these hooks: the test id `left-to-allocate` (the "left to spend" figure; the name predates the wording), `data-testid="plan"` with `data-paycheck-id` (empty on a draft), `data-testid="summary-bar"`, the list names "Bills due" and "Plan checklist", the region "Add to plan", and accessible names such as "Paycheck amount", "Amount for {name}" and "Remove {name}". `e2e/helpers.ts` and the auth and backup specs look for plain visible "Settings" and "Invites" links in the desktop header, so keep those out of the "More" menu. Role-name locators match substrings, so use `exact: true` for "Plan", "Bills", "Add" and "Amount".

## 4. How deployment really works

- Railway project **Budget** (`2b278ecc-300d-4991-98bb-17252c7e04c9`), service **Budgeting** (`60d6bdc1-3c72-4de5-ad23-98aba8f6c048`), environment **production** (`16c83a3b-8d1d-4476-bcb6-6ab073be234c`), region sfo, one replica, a volume mounted at `/data`, public domain on port 3000.
- Variables that exist on the service (names only): `APP_TIMEZONE`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `DATA_ENCRYPTION_KEY`, `ORIGIN`, `PORT`. `ORIGIN` and `BETTER_AUTH_URL` must be the full `https://...` URL. `list-variables` on the Railway tools returns values in plaintext: avoid it.
- Railway builds the **repository's original branch** (`claude/vibrant-galileo-bo0ndu`); the owner could not change that setting. So `.github/workflows/ci.yml` has a final job, `deploy-branch`, that runs only on `main` after `check` and `docker` pass and fast-forwards that branch to `main`. Merging to `main` therefore deploys, but only green builds do.
- A commit whose message contains `[skip ci]` skips CI, so it does **not** redeploy. Use it for documentation-only commits (this file was added that way).
- Merge pull requests with a merge commit, as PRs 1 to 3 were. A squash merge copies the branch's commit subjects into one commit on `main`; if any of them contains `[skip ci]` (`claude/paycheck-sheet` has four), CI does not run and nothing deploys.
- The service builds **our `Dockerfile`** (checked in the build log: `COPY litestream.yml`, `COPY scripts/start.sh` stages), even though the service config shows a stale "RAILPACK" label. The Dockerfile sets `DATABASE_PATH=/data/budget.db`, so the SQLite file is on the persistent volume. `railway.json` configures the health check (`/healthz`) and one replica.
- **Backups:** `LITESTREAM_BUCKET` is not set, so `scripts/start.sh` runs without Litestream and logs "running WITHOUT backups". The only backup is the admin page's "Download a backup now" button (Invites page). Restore steps are in `docs/go-live.md` (Path A, step 7). Adding continuous backups to Cloudflare R2 needs only the `LITESTREAM_*` variables, no code change (Path B in the same file).
- Fly.io (Path B in `docs/go-live.md`, `fly.toml`) was written and tested in CI but **never deployed**.

## 5. History

| Change | Notes |
| --- | --- |
| First version | Monthly envelope budget, ledger, import, SimpleFIN, rules, reconcile, reports, PWA, Fly/Litestream deploy. |
| PR #1 | Paycheck planner replaces the monthly budget: onboarding, bills, plans, tick/untick, projected balances, linking synced transactions, per-paycheck report. |
| Direct commits to `main` | Railway target (`railway.json`), admin backup download, `npm run setup`, Fly app naming and runbook, the CI `deploy-branch` job. |
| PR #2 | Calendar of recurring charges; bills auto-add to open plans. |
| PR #3 | "Calm, revised" restyle: tokens, tab bar, ring, donut and rings in reports. |
| Paycheck sheet (`claude/paycheck-sheet`) | Home becomes one sheet per paycheck: draft preview, "Plan this paycheck", "left to spend", Check off mode, amber bills card, quick bill form, new setup. No migration. |

Older specs: `docs/plan.md` (the planner spec and its addenda; mostly historical now), `docs/research.md` (why this stack), `docs/archive/` (the first plan).

## 6. What I could not verify, and drift to fix

Nothing below has been started.
- **The paycheck sheet's tap counts** ("one screen, 6 taps" in spec.md) were checked in Chromium at 390x844 only. iOS Safari may not raise the keyboard when focus moves to "What's it for?" after "Add", so check the flow once on a real iPhone before quoting a number (amendment A9).
- **"Disconnect" on Settings, Bank sync** now asks inside `use:enhance` like the other confirms, but no browser test covers it: it needs a SimpleFIN connection, which the e2e suite does not set up.
- **Known gap: a "Move it" offer for a plan whose dates were set by hand.** `/settings/pay` (`plansOffSchedule` in `repo/paychecks.ts`) offers to move running plans that no longer match the schedule. It skips plans created after the paydays last changed, but a plan created _before_ that change whose dates the person then edited by hand (for example a late payday) is still offered a move back. The offer only appears on that page and nothing changes until "Move it" is tapped. Closing it needs a column recording when a plan's dates were last set by hand; do not use the plan's `updatedAt` as a shortcut, because it changes on any edit and would hide offers amendment A21 requires.
- **Known gap: a paid bill whose day is then moved much earlier.** A checked-off bill item stands for the due date nearest to it (A21). If a monthly bill is paid and its day is then moved earlier by more than half a cycle (paid Dec 28, day changed to the 12th), the nearest date is next month's, so the January charge is not added to the open plan by the sync. A rule that fixes this and keeps the existing "no second item for the same charge" test: for monthly and yearly bills the paid item stands for the charge in the same calendar month or year. That changes A21, so it was left for a decision.
- **`docs/go-live.md` Path A step 1 says Railway should deploy branch `main`.** In reality it follows `claude/vibrant-galileo-bo0ndu` (section 4). Update the text.
- **Network access from a session:** at the time of writing the session sandbox could not reach `*.railway.app` with `curl`; use the Railway tools (project, service and environment ids above) to read deployments, status and logs instead.
- **GitHub access:** the built-in GitHub MCP tools are retired. `gh` was installed, but `gh auth status` reported a failed login with `GH_TOKEN` in the last container. REST through `gh api` is the intended route; **test it first**. If it still fails, tell the owner what is blocked (opening and merging PRs) instead of looking for another way. `git push` to the repository worked in earlier containers; confirm it in yours.
- Google Fonts load from a third party (cross-origin) and the service worker does not cache them, so offline the app falls back to the system font. Self-hosting the font files is a small follow-up.
- SimpleFIN sync has only been tested against a fake bridge; no real bank account has been connected.
- The service worker precaches the app shell; a visitor with an old installed copy needs a reload or two to see a new release.

## 7. Suggested next steps (only if the owner asks)

Continuous backups to Cloudflare R2; self-hosted font; connecting SimpleFIN for one real account; dark mode; fixing the doc drift above. Auto-drafting paychecks was explicitly declined.

## 8. Housekeeping for the new session

- The previous session's task list, scratch files, screenshots and plan file are gone with its container. Only what is in this repository and on the design canvas survived.
- Follow the commit-trailer instructions in your own session's attribution notice; end every commit message with the trailers it names.
- Use a branch per piece of work; keep `main` deployable.
