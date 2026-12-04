# Paycheck sheet: build plan

Six milestones, built in order. Each one leaves `npm run check`, `npm run lint`, `npm test` and the Playwright suite green. Read spec.md and amendments.md with each brief.

## M1 Correctness and data groundwork: the right paycheck, the right window, safe bill sync, dated items, timezone

Goal: fix the confirmed bugs at the data level and add the server support later milestones need. Almost no visible change; the Playwright suite must pass WITHOUT edits. Read spec sections 5 and 6 first. Repo: SvelteKit 2, Svelte 5 runes, SQLite via Drizzle. Rules: integer cents, YYYY-MM-DD strings, every query scoped by userId, no schema migration.

A. src/lib/planner/payday.ts (pure, table-tested)
- Add `paydayOnOrBefore(s, date)`: the last scheduled payday on or before `date` (weekly/biweekly by stepping from anchorDate with floor; monthly/semimonthly from the candidate days of this and the previous month).
- Add `paydayToPlan(s, plans: {date: string; windowEnd: string}[], today)` returning `{ date, nextDate, late: boolean, alternative: {date, nextDate} | null }`, exactly as spec 5.2. `covered(d)` = some plan has `date <= d < windowEnd`. Reproduce every row of the table in spec 5.2 as test cases.

B. src/lib/server/repo/paychecks.ts
1. `suggestNextPaycheck`: load all the user's plans (date, nextDate -> windowEnd) and use `paydayToPlan` when a schedule exists. `PaycheckSuggestion` gains `late` and `alternative` (false / null without a schedule). The first suggestion is never before the schedule's anchorDate. Existing expectations at paychecks.test.ts lines 316-331 still hold.
2. Replace `pickHomePaycheck` (delete it) with pure `pickHomeView(plans: {id, date, windowEnd}[], target: {date, nextDate, late} | null, today)` returning `{ lead, others }` where each is `{kind:'plan', id}` or `{kind:'draft', date, nextDate, late}`; rules in spec 5.3, `PLAN_LEAD_DAYS = 2` exported. Also export `pickCurrentPlan(plans, today)` (window contains today, else earliest ahead, else latest) for the reports page.
3. Add `draftPaycheck(db, userId, today, ask?: {date?, nextDate?})` returning `{ date, nextDate, late, alternative, amountMinor, accountId, accountName, billsDue, dueBeforePayday, hasAnyBills }` and writing nothing. `billsDue = billsDueBetween(date, nextDate)`. `dueBeforePayday` = occurrences in no plan with `max(today, paydayOnOrBefore(schedule, date - 1 day)) <= due < date`; empty when `ask.date` is given, when date <= today, or without a schedule.
4. Dated items: `resolveLine` (line 286-295) keeps `input.dueDate` for savings, debt and spending lines when it passes `isDate` (otherwise ValidationError 'Pick a valid day'), null when empty. `LinePatch` becomes `Omit<Partial<LineInput>, 'kind' | 'billId'>`; `updateLine` passes `dueDate` through for non-bill lines and ignores it for bill lines.
5. `updatePaycheck`: when `date` or `nextDate` changed, inside the same transaction delete this plan's planned (not done) bill lines whose dueDate is outside the new `[date, windowEnd)`, and `addLine` every occurrence from `billsDueBetween(newDate, newEnd)` that has no plannedLineId and was not inside the old window. Return `{ removed: {label, dueDate}[], added: {label, dueDate}[] }` (empty arrays otherwise).
6. `confirmLine` and `confirmIncome` return a description: `{ type: 'transfer' | 'expense' | 'income' | 'none', amountMinor, label, fromAccountName, toAccountName, date }` (`none` for earmarked spending, $0 lines and already-done calls). Ledger behaviour must not change.

C. src/lib/server/repo/bills.ts and bill-sync.ts
- `BillOccurrence` gains `plannedPaycheckDate: string | null` (join `paycheck` in `billsDueBetween`).
- `syncBillIntoPlans(db, userId, billId, opts?: { previous?: {name: string; amountMinor: number}; today?: string })` now returns `{ added: AddedBillLine[]; touched: string[] }` (`touched` = ids of plans where a line was added, removed or actually changed). Changes: (1) the refresh sets `label` only when the line's label equals `previous.name` and `amountMinor` only when it equals `previous.amountMinor`; accounts and category are still refreshed; without `previous`, label and amount are left alone. (2) New occurrences are added only to plans with `status !== 'confirmed'` AND `windowEnd(p) > today`.
- `updateBill` reads the old row, passes `previous`, returns `{ touched }`. `createBillAndPlan` keeps returning `{ id, added }`. `endBill` passes the bill itself as `previous`.

D. src/lib/server/forms.ts: `parseLinePatch` reads `dueDate` when present ('' -> null).

E. src/lib/server/paycheck-actions.ts
- `addLine`: when kind is `savings` and no `toAccountId` is posted, inside one `db.transaction` use the user's first non-archived account of type `savings`, or create one named by the posted `newAccountName` (default 'Savings') with `createAccount` (no opening balance), then add the line.
- `confirmLine` / `confirmIncome` return `{ confirmed: true, message, undo: { action: 'unconfirmLine' | 'unconfirmIncome', id } }`; build `message` with a new pure `describeConfirm(result)` in src/lib/planner/describe.ts producing the four sentences in spec 4.3.
- `updateLine` failures return `fail(400, { error, lineId })`.
- describe.ts also gets `paydayHeadline(today, date)` (spec 4.1 item 2).

F. Minimal UI so the fixes are live
- src/routes/(app)/+page.server.ts: build the view with `pickHomeView` (target = the suggestion; null when there is no schedule and a plan's window contains today). `home` = the lead plan via `getPaycheck`, or null when a draft leads. `upcoming` and `upcomingEnd` come from `draftPaycheck` (window `[target.date, target.nextDate)`), replacing the today-to-next-payday window at lines 32 and 45. In +page.svelte keep the 'No paycheck planned yet' card and the 'New paycheck' link; when the suggestion is late the sentence reads 'You were paid {day} and haven't planned it yet.'; the header prints only today's date.
- src/routes/(app)/reports/+page.server.ts uses `pickCurrentPlan`.
- src/lib/components/PaycheckPlan.svelte lines 173 and 226: the name and sub-text are no longer a `<label for>` of the checkbox (use a div), so only the box ticks. Keep each checkbox's aria-label.
- src/routes/(app)/bills/[id]/+page.svelte line 36: 'Bill saved. Plans you haven't checked off were updated too.'

G. Timezone: in scripts/start.sh, before either `exec`, add `if [ -z "$TZ" ] && [ -n "$APP_TIMEZONE" ]; then export TZ="$APP_TIMEZONE"; fi`. In src/lib/month.test.ts add a case that sets `process.env.TZ = 'America/New_York'`, expects `today(new Date('2026-12-04T03:00:00Z'))` to be '2026-12-03', then restores TZ (Node re-reads TZ at runtime; checked on Node 22). Add one line to docs/go-live.md. Add a comment on `dueDate` in src/lib/server/db/schema.ts: 'Bill occurrence date, or the day a one-off item is needed by. A bill item is kind = bill.' (comment only, no migration).

Not in this milestone: any new screen, any e2e edit.

**Files:** src/lib/planner/payday.ts, src/lib/planner/payday.test.ts, src/lib/planner/describe.ts, src/lib/planner/describe.test.ts, src/lib/server/repo/paychecks.ts, src/lib/server/repo/paychecks.test.ts, src/lib/server/repo/bills.ts, src/lib/server/repo/bills.test.ts, src/lib/server/repo/bill-sync.ts, src/lib/server/repo/bill-sync.test.ts, src/lib/server/forms.ts, src/lib/server/forms.test.ts, src/lib/server/paycheck-actions.ts, src/lib/server/paycheck-actions.test.ts, src/lib/server/db/schema.ts, src/routes/(app)/+page.server.ts, src/routes/(app)/+page.svelte, src/routes/(app)/reports/+page.server.ts, src/lib/components/PaycheckPlan.svelte, src/routes/(app)/bills/[id]/+page.svelte, scripts/start.sh, src/lib/month.test.ts, docs/go-live.md

**Acceptance:**

- Weekly pay, next payday Fri Dec 4, gym $100 monthly on the 7th, no plan for Dec 4, opened Thu Dec 3: home shows the gym (due Mon, Dec 7) in the bills card titled for Fri, Dec 11.
- With an old unticked Nov 27 plan and a Dec 4 plan, home shows the Dec 4 plan; with only a fully ticked Nov 27 plan on Thu Dec 3, home shows the 'No paycheck planned yet' card for Dec 4 with its bills.
- Payday Wed Dec 2 with no plan, opened Thu Dec 3: suggestNextPaycheck returns Dec 2 to Dec 9 with late = true and alternative Dec 9, and the New paycheck form arrives with those dates and the gym listed.
- A schedule whose anchor is in the future is never offered a payday before the anchor.
- Tapping an item's name or sub-text in the checklist does nothing; only the checkbox records.
- A plan amount typed by hand survives an unrelated edit to its bill; a bill whose first date is in the past is not added to a plan whose window has ended.
- Changing a plan's next payday removes bill items now outside the window and adds newly covered ones, and reports both.
- A spending line saved with dueDate 2030-01-07 reads back with it; billsDueBetween and bill sync results are unchanged by it.
- Posting addLine with kind savings and no account creates one 'Savings' account and reuses it on a second post.
- today() returns the New York date when TZ is America/New_York.
- npm run check, npm run lint and npm test pass; the Playwright suite passes with no spec edited.

**Tests to update:**

- src/lib/planner/payday.test.ts: new tables for paydayOnOrBefore and paydayToPlan (all rows of spec 5.2)
- src/lib/server/repo/paychecks.test.ts: replace 'picks the home paycheck' with pickHomeView and pickCurrentPlan cases (spec 5.3); extend 'suggests the next payday without a plan' with late, anchor and alternative cases; add dated-item, updatePaycheck window-sync, draftPaycheck and confirm-result cases
- src/lib/server/repo/bill-sync.test.ts: lines 134 and 246 expect { added: [], touched: [] }; add the ended-plan and hand-edited-amount cases; 'refreshes planned lines from the bill' still passes because the line equals the previous values
- src/lib/server/repo/bills.test.ts: plannedPaycheckDate on occurrences; updateBill returns touched
- src/lib/server/forms.test.ts: 'parses lines and line edits' gains dueDate in a patch
- src/lib/server/paycheck-actions.test.ts: inline savings account; confirm message and undo payload; lineId on an updateLine failure
- src/lib/planner/describe.test.ts: paydayHeadline and describeConfirm tables
- src/lib/month.test.ts: today() follows TZ
- e2e: none

## M2 Home becomes the paycheck sheet: live preview, "Plan this paycheck", pinned amount left; the New paycheck form is retired

Goal: opening the app shows the next paycheck, what is left and the bills due before the following payday, before any tap; one button saves it as a plan on the same screen. Read spec 4.1, 4.2 (items 1-4, 8-10), 4.8, 5.3, 5.4 and 7. M1 is merged: `pickHomeView`, `draftPaycheck`, `paydayHeadline`, `BillOccurrence.plannedPaycheckDate` and `updatePaycheck`'s return value exist. In this milestone the saved plan still uses the old checklist and the old 'Add to plan' picker underneath the new bar and card; M3 replaces them. Phone first (390px); keep the tokens in src/app.css.

Server
1. src/lib/server/forms.ts: `parsePaycheckPatch(f)` returns only the fields present among `date`, `amount`, `nextDate`, `note`.
2. src/lib/server/paycheck-actions.ts, new shared actions (used by `/` and `/paychecks/[id]`):
- `startPlan`: `parsePaycheckForm(form)` for date, nextDate, amount and the hidden `bills` values; accountId and incomeCategoryId always come from `suggestNextPaycheck` on the server (ValidationError 'Add an account first' when none). `createPaycheck(...)`. Then redirect 303 to `/` when `pickHomeView` now leads with the new plan, else to `/paychecks/<id>`.
- `updatePaycheck`: addressed by `paycheckId`, uses `parsePaycheckPatch`, returns `{ saved: true, moved }` from the repo result.
- `deletePaycheck`: addressed by `paycheckId`, redirects to `/`.
3. src/routes/(app)/+page.server.ts: if `?plan=` is a valid date and a plan is dated exactly that day, redirect to `/paychecks/<id>`; if valid otherwise, the lead is a draft for it (`next` from `?next=` when valid and later, else the suggestion's when the date matches, else the schedule's next payday, else +14 days). Otherwise use `pickHomeView`. Return `{ today, schedule, lead: {kind:'plan', paycheck} | {kind:'draft', draft}, others, hasAnyBills, hasPlans, lineAccounts, groups }`. `others` rows carry what spec 4.8 prints (plan: date, leftMinor; draft: date, amount, count and total of bills in no plan). Stop loading accounts, the uncategorized summary and the paycheck list here. The onboarding redirect stays.
4. src/routes/(app)/paychecks/new/+page.server.ts becomes a load that redirects to `/?plan=<date>` (date from `?date=` when valid, else the suggestion) plus `&next=` when `?next=` or `?nextDate=` is valid; delete its +page.svelte and the create action.
5. src/routes/(app)/paychecks/[id]/+page.server.ts: drop the local `update` and `delete` actions (the shared ones replace them); add `hasAnyBills` to the load.
6. New src/routes/(app)/paychecks/+page.server.ts and +page.svelte: title 'All paychecks', `PaycheckList` with `listPaychecks`, and a link 'Plan another paycheck' to `/paychecks/new`.

Components
- `PlanSheet.svelte` (new): renders spec 4.1 for a draft and spec 4.2 for a plan. Root element `<section data-testid="plan" data-paycheck-id={id or ''}>`. The draft is one plain POST form to `?/startPlan` with hidden `date`, `nextDate`, one `bills` input (`billId|dueDate`) per counted bill, and the visible amount; disable the button while submitting. It also renders the 'other payday' link, 'Different dates?' (GET form with fields named `plan` and `next`), and for a plan the closed section 'Edit dates or note' (posts `?/updatePaycheck`, shows the moved-bills message) with 'Delete this plan' (posts `?/deletePaycheck` after a confirm; disabled with 'Uncheck everything first.' when income or any item is done).
- `SummaryBar.svelte` (new): spec 4.1 item 4. Sticky (`top-0`, `md:top-14`), surface background. Amount field with accessible name 'Paycheck amount'; on a plan it posts `?/updatePaycheck` on change. The figure keeps `data-testid="left-to-allocate"` and shows `formatMoney(left)`; left = typed amount (parsed with `parseMoney`, falling back to the server value) minus the items (draft: the counted bills). Label 'left to spend', 'of $X', caption, red and 'over' when negative. Only one sheet is on a page, so the test id stays unique.
- `DueBills.svelte` (new, replaces UpcomingBills.svelte, which is deleted): the amber card of spec 4.1 item 5 and 4.2 item 4. List `aria-label="Bills due"`. On a plan, in this milestone, each row is name / day / amount / one of 'In this plan ✓', an 'Add it' button (aria-label 'Add {name} to plan', posting `?/addLine` with kind bill, billId, dueDate) with the sentence '{name}, {amount}, is due {day} and isn't in this plan.', or the link 'In your {day} plan'. Includes the no-bills, nothing-due, shortfall and gap variants. 'Add a bill or subscription' is a link to `/bills` for now.
- `PaycheckPlan.svelte`: delete the header block (lines 90-152: eyebrow, pills, ring, table, 'still to allocate' / 'Every dollar has a job') and the 'Open plan' link; keep the checklist and the leftover button. `AddLinePicker.svelte` and `ProjectedBalances.svelte` stay as they are.
- `PaycheckList.svelte`: remove the 'New paycheck' button; '$X left to spend' instead of 'left to allocate'.
- src/routes/(app)/+page.svelte: `data-testid="home"` wrapper; the 'Set up your pay schedule' card when there is no schedule; `PlanSheet`; then for a plan the stripped PaycheckPlan, AddLinePicker and ProjectedBalances; then the 'Other paychecks' card of spec 4.8 with the link 'All paychecks'. Remove the Accounts / Net worth card, the uncategorized banner and the page heading 'Paychecks'.
- src/routes/(app)/paychecks/[id]/+page.svelte: '← All paychecks', then the same composition as home without the other-paychecks card.
- src/routes/(app)/transactions/+page.svelte and its load: show '{n} transaction needs a category' / '{n} transactions need a category' linking to `?uncategorized=1` at the top.
- src/routes/(app)/calendar/+page.svelte: 'Plan it' links to `/?plan={day}`.

Playwright edits (same change)
- e2e/planner.test.ts part 1 line 24: `{ name: 'Bills', exact: true }`.
- part 2 opening (lines 107-125): go to `/paychecks/new?date=2030-01-03&next=2030-01-17`, expect the URL to end `/?plan=2030-01-03&next=2030-01-17`, fill 'Paycheck amount' with 2000, expect the 'Bills due' list to have a Netflix row with $15.49 and no Rent row, expect left-to-allocate '$1,984.51' before saving, click 'Plan this paycheck', expect URL `/`, read `paycheckId` from `getByTestId('plan')`'s `data-paycheck-id`, expect the Netflix row to contain 'In this plan'. Keep the 'due Jan 9 · Subscriptions' check.
- part 2: drop the 'Every dollar has a job' assertion (line 147); line 159 opens 'Edit dates or note' and expects 'Delete this plan' to be disabled; lines 187-196 become: home left-to-allocate '$0.00', home `data-paycheck-id` equals paycheckId, then `/paychecks` where the 'All paychecks' list's first item contains 'Partly confirmed'.
- part 3 line 246: expect the button 'Plan this paycheck' instead of 'No paycheck planned yet'.
- e2e/onboarding.test.ts lines 35-52: expect the button 'Plan this paycheck'; read the three balances on `/accounts` (list items) instead of the removed snapshot; line 53 uses `{ name: 'Paychecks', exact: true }`.
- e2e/calendar.test.ts line 13: build `planHref` from `data-paycheck-id` on home.

Not in this milestone: the add row, check-off mode, the bill form, setup, navigation.

**Files:** src/routes/(app)/+page.server.ts, src/routes/(app)/+page.svelte, src/lib/components/PlanSheet.svelte, src/lib/components/SummaryBar.svelte, src/lib/components/DueBills.svelte, src/lib/components/UpcomingBills.svelte, src/lib/components/PaycheckPlan.svelte, src/lib/components/PaycheckList.svelte, src/lib/server/paycheck-actions.ts, src/lib/server/paycheck-actions.test.ts, src/lib/server/forms.ts, src/lib/server/forms.test.ts, src/routes/(app)/paychecks/new/+page.server.ts, src/routes/(app)/paychecks/new/+page.svelte, src/routes/(app)/paychecks/[id]/+page.server.ts, src/routes/(app)/paychecks/[id]/+page.svelte, src/routes/(app)/paychecks/+page.server.ts, src/routes/(app)/paychecks/+page.svelte, src/routes/(app)/transactions/+page.server.ts, src/routes/(app)/transactions/+page.svelte, src/routes/(app)/calendar/+page.svelte, e2e/planner.test.ts, e2e/onboarding.test.ts, e2e/calendar.test.ts

**Acceptance:**

- Owner's example, Thu Dec 3 with no Dec 4 plan: with zero taps home shows 'Payday tomorrow', 'Fri, Dec 4 paycheck', '$900.00' left to spend of $1,000.00 and the amber card 'Due before your next payday (Fri, Dec 11)' with 'Gym membership · Mon, Dec 7 · $100.00'; no paycheck row exists in the database.
- Typing 950 in 'Paycheck amount' changes the figure to $850.00 with no request; typing 50 shows the red line that the bills come to $50.00 more than this paycheck.
- 'Plan this paycheck' creates exactly one plan containing the gym item and leaves the person on / with the same sheet, now saved; the app never creates a plan without that tap.
- At 390x844 the 'Plan this paycheck' button is fully above the tab bar without scrolling when one bill is due.
- On Wed Dec 9 with the Dec 4 plan, home leads with the Dec 11 draft and lists the Dec 4 plan under 'Other paychecks'; on Mon Dec 7 the Dec 4 plan leads and a 'Next payday Fri, Dec 11 ... Plan it' row is listed.
- A bill removed from a plan shows '..., is due Mon, Dec 7 and isn't in this plan.' with 'Add it', and 'Add it' restores it.
- /paychecks/new and /paychecks/new?date=2030-01-03 redirect to /?plan=...; /paychecks lists every plan; /paychecks/<id> shows the same sheet.
- Changing the next payday under 'Edit dates or note' says which bills left or joined the plan.
- Home no longer shows Accounts, Net worth, the category banner or the paycheck list; data-testid 'left-to-allocate' appears once per page.
- check, lint, unit tests and the full Playwright suite pass.

**Tests to update:**

- e2e/planner.test.ts: part 1 line 24; part 2 lines 107-125, 147, 159, 187-196; part 3 line 246 (details in the brief)
- e2e/onboarding.test.ts: lines 35-53
- e2e/calendar.test.ts: line 13
- src/lib/server/paycheck-actions.test.ts: startPlan (creates with bills, picks the account server-side, redirect target), updatePaycheck patch, deletePaycheck
- src/lib/server/forms.test.ts: parsePaycheckPatch

## M3 Planning on the sheet: one add row with an optional day, tap to edit, automatic "Left to spend"; checking off becomes its own mode with Undo

Goal: the owner's example takes 6 taps on one screen and planning can never record money. Read spec 4.2 (items 4-8), 4.3, 4.4, 5.6 and 5.7. M1 and M2 are merged: the server already stores `dueDate` on non-bill items, creates a savings account when `addLine` gets kind savings without `toAccountId` (optional `newAccountName`), returns `{ message, undo }` from `confirmLine` / `confirmIncome` and `{ error, lineId }` from a failed `updateLine`. This milestone is UI plus one pure helper.

1. src/lib/planner/plan-math.ts: add `planSplit(paycheck: {amountMinor}, lines: PlanLine[])` returning `{ bills, planned, left }` (bills = kind 'bill', planned = the rest) with tests. Use it in SummaryBar for the bar segments and caption.

2. Live figures: `PlanSheet` owns the drafts (paycheck amount, each row's amount, the add row's amount) and passes one computed `left` to `SummaryBar`, the leftover row and the add row's hint. Parse with `parseMoney`; an unparseable field counts as its last saved value. After every save the server data replaces the drafts.

3. `AddRow.svelte` (new; replaces AddLinePicker.svelte, which is deleted). A section with the heading 'Add to plan' (keep that accessible name). Chips: one per non-debt account other than the paycheck's own, savings type first, labelled with the account name; if there is none, one chip 'Savings' that posts kind savings with `newAccountName=Savings`; one per credit or loan account; one per bill in `billsDue` with no plan ('{name} {amount}'), which submits at once (kind bill, billId, dueDate). Fields 'What's it for?', 'How much?', button 'Add' (disabled until there is a name or a chosen chip, and an amount). 'When? (optional)' appears for free text only: one toggle chip per day from `paycheck.date` to the day before `windowEnd`, labelled like 'Mon 7', posting `dueDate`; a date input with min and max when the window is longer than 14 days. Hint under the amount: '{amount} left after this' / '{amount} over after this'. It posts the existing `?/addLine`: free text -> kind spending + label + dueDate; savings chip -> kind savings + toAccountId; debt chip -> kind debt + toAccountId. No category and no cash-account field. On success clear the fields, deselect the chip and focus 'What's it for?'; picking a savings or debt chip focuses 'How much?'.

4. Rows (inside PlanSheet or a small `PlanRows.svelte`): bill items render inside the amber card (DueBills) as name button / day / amount input; other items under the heading 'Your plan', dated first by dueDate then by sort. Sub-text: 'by {day}' for a dated free-text item, 'to {account}' for savings, '{account} payment' for debt, nothing otherwise. Amount input keeps `aria-label="Amount for {label}"` and posts `?/updateLine` on change; on failure show the error under that row (match `form.lineId`) and restore the value. Non-bill rows have ✕ (`aria-label="Remove {label}"`, `?/removeLine`); bill rows have no ✕. Tapping a name opens the editor of spec 4.4 under the row: for items 'Name', 'When?' chips with 'No date' (free-text items only), 'Save' (`?/updateLine` with label and dueDate), 'Remove from plan'; for bills the two sentences, a link to `/bills/{billId}` and 'Skip this time' (`?/removeLine`). Done rows show 'Done ✓' or 'Paid ✓' with a plain amount. No checkbox anywhere in Plan mode and no 'Paycheck received' row.

5. Leftover row and removals: add the 'Left to spend' row of spec 4.2 item 7. Remove from the sheet the 'Use $X as spending money' button and the 'This plan spends more than the paycheck' sentence. Keep the `allocateLeftover` action and repo function (their unit tests stay).

6. `ProjectedBalances.svelte`: becomes a closed `<details>` with summary 'After this plan' followed by '{name} {after}' for the first two accounts; drop the 'Spending money until next payday' sentence and the `spendingMoneyMinor` prop; render nothing when every `before` is 0. Keep `data-testid="projected-{accountId}"`.

7. Check off mode: a two-button switch under the summary bar, 'Plan' and 'Check off {done}/{total}' (total = items + 1 for the paycheck), `aria-pressed`, local state that always starts on Plan. `CheckOffList.svelte` (new, extracted from PaycheckPlan.svelte, which is then deleted): the note of spec 4.3, the list `aria-label="Plan checklist"`, the 'Paycheck received' row, one row per item with the checkbox (`aria-label` = the item's label, exact names kept), no label wiring, the 'Looks received / Looks paid ... Link' chips and the 'linked' tag as today. After a tick show `form.message` in a `role="status"` line with an 'Undo' button posting the action and id from `form.undo`. Ledger behaviour is untouched.

8. `StatusPill.svelte`: labels 'Planned', 'In progress', 'All done'. In PaycheckList show the pill only when the status is not 'planned'.

Playwright edits
- e2e/planner.test.ts part 2: `picker` stays `getByRole('region', { name: 'Add to plan' })`. Savings: click chip 'Emergency' (exact), fill 'How much?' 90, click 'Add' (exact); left $1,894.51; 'to Emergency' visible; 'Amount for Emergency' -> 100 -> $1,884.51. Debt: chip 'Visa', 150, Add; left $1,734.51; 'Visa payment' visible. New: fill 'What's it for?' 'Gift', 'How much?' 50, click day chip 'Mon 7', Add; expect a row with 'by Mon, Jan 7' and left $1,684.51; click 'Remove Gift'; left $1,734.51. Replace the three spending-money assertions (lines 145-148) with: 'Left to spend' visible and left $1,734.51. Projected balances are unchanged ($350.00, -$150.00, $2,734.51). Click the 'Check off' switch before each group of checkbox steps (after every `page.goto`). After ticking Emergency expect the status line to contain 'Moved $100.00 from Main checking to Emergency'. End of test: home left '$1,734.51'; on /paychecks the first item contains 'In progress'.
- part 4: click 'Check off' before using the Netflix checkbox and the 'Plan checklist' row (twice: after each goto of the plan).
- e2e/calendar.test.ts last block: `Amount for Gym` is still '100.00' in Plan mode; click 'Check off' before looking for the 'Plan checklist' row; left-to-allocate is '$1,634.51' (no spending-money item exists any more).

Not in this milestone: the bill form, setup, navigation.

**Files:** src/lib/planner/plan-math.ts, src/lib/planner/plan-math.test.ts, src/lib/components/PlanSheet.svelte, src/lib/components/SummaryBar.svelte, src/lib/components/DueBills.svelte, src/lib/components/AddRow.svelte, src/lib/components/CheckOffList.svelte, src/lib/components/AddLinePicker.svelte, src/lib/components/PaycheckPlan.svelte, src/lib/components/ProjectedBalances.svelte, src/lib/components/StatusPill.svelte, src/lib/components/PaycheckList.svelte, src/routes/(app)/+page.svelte, src/routes/(app)/paychecks/[id]/+page.svelte, e2e/planner.test.ts, e2e/calendar.test.ts

**Acceptance:**

- Owner's example from the saved Dec 4 plan: chip Savings, 500, Add; 'Mom's birthday gift', 100, 'Mon 7', Add. The sheet reads '$300.00' left to spend, the gym at $100.00 in the amber card, 'Savings · to Savings · 500.00', 'Mom's birthday gift · by Mon, Dec 7 · 100.00' (name not cut off) and 'Left to spend $300.00'. Counting the 'Plan this paycheck' tap that is 6 taps and 3 typed values.
- After that planning session no transaction exists and Checking and Savings balances are unchanged; Plan mode contains no checkbox and tapping any name or row records nothing.
- While typing 500 in 'How much?' the pinned figure and the hint show $400.00 before 'Add' is pressed; typing 600 into an existing row's amount updates the figure before blur.
- Planning $50 more than the paycheck shows the red figure and 'Over by $50.00' with the sentence telling the person to lower an amount; nothing asks them to allocate a positive remainder.
- A user with no savings account sees a 'Savings' chip; using it creates one account named Savings and the item 'to Savings', without leaving the sheet.
- 'Skip this time' on the gym removes it and the amber card shows the 'isn't in this plan' warning with 'Add it'.
- Check off mode appears only after tapping 'Check off'; ticking Savings shows 'Moved $500.00 from Checking to Savings.' with Undo, and Undo restores both balances.
- A bad amount in a row shows 'Enter an amount' under that row and the old value returns.
- 'After this plan' is a closed line and is absent when every balance is $0.
- check, lint, unit tests and the full Playwright suite pass.

**Tests to update:**

- e2e/planner.test.ts: part 2 lines 127-196 and part 4 lines 256-283 (details in the brief)
- e2e/calendar.test.ts: lines 53-60
- src/lib/planner/plan-math.test.ts: planSplit

## M4 Bills & subscriptions: a three-field form, adding one without leaving the plan, and saying what happened

Goal: adding 'Gym membership, $100, the 7th' is three fields from wherever the person is, and they are told where it landed. Read spec 4.5, 4.7 and 5.5. M1-M3 are merged: `createBillAndPlan` returns `{ id, added }`, `updateBill` returns `{ touched }`, the sheet shows an amber card (`DueBills.svelte`) whose 'Add a bill or subscription' control is currently a link to /bills, and dated one-off items exist (`paycheck_line.due_date` on non-bill items).

1. src/lib/server/forms.ts: `parseQuickBillForm(f)` -> `BillInput`. Fields: `name`, `amount`, `startDate` ('Next charge'), `repeat` in monthly | weekly | biweekly | yearly | once, optional `accountId`, `categoryId`, `payToAccountId`, `endedAt`. Mapping: monthly -> frequency monthly, dayOfMonth = day of startDate; weekly / biweekly -> every_n_weeks with intervalWeeks 1 / 2; yearly -> monthOfYear and dayOfMonth from startDate; once -> once. `accountId` may be ''.
2. New src/lib/server/bill-actions.ts: `defaultBillAccountId(db, userId)` = the pay schedule's deposit account if it still exists and is not archived, else the first checking account, else the first non-debt account, else throw ValidationError('Add an account first'). `addBillFromForm(db, userId, form, today)`: parse (quick form when `repeat` is posted, else `parseBillForm`), fill the default account, `createBillAndPlan`, and return `{ name, nextDue, plans: [{ paycheckId, date, leftMinor }] }` (one entry per distinct plan in `added`, with that plan's remaining amount after the add).
3. Actions: add `addBill` to `paycheckActions` (so it works on `/` and `/paychecks/[id]`) returning `{ billAdded }`; `/bills` `create` returns `{ billAdded }`; `/calendar` `create` keeps its redirect with `added=<paycheckId|none>`. All three call `addBillFromForm`.
4. `QuickBillForm.svelte` (new): spec 4.5. Labels exactly 'Name', 'Amount', 'Next charge', group 'Repeats' with radio chips 'Every month' (default), 'Every week', 'Every 2 weeks', 'Every year', 'Just once'; `<details>` 'More options' with 'Paid from' (only when more than one non-debt account), 'Category', 'Pays off' (only when a credit or loan account exists), 'Stops after'; submit 'Add bill'. Props: accounts, groups, action, initial date, error, onsaved, `suggest` (show the name chips Rent, Phone, Gym, Netflix, Spotify; pass true only when the person has no bills).
5. Sheet: in `DueBills.svelte` the control becomes a button 'Add a bill or subscription' that opens `QuickBillForm` in place (action `?/addBill`), on the draft and on a saved plan. Show the status sentence from `form.billAdded` using the three variants of spec 4.5 (in a plan, with the 'over' addition when `leftMinor < 0`; due inside the shown window on a draft; otherwise).
6. /bills: title 'Bills & subscriptions', sub-text 'What charges you regularly, and when.' with the Calendar link, toggle button 'Add a bill or subscription', the quick form, the status sentence, the new empty-state text (spec 4.7). Remove the row 'End' and 'Delete' forms, the `end` and `delete` list actions and the 'Manage categories' link. Keep the list names 'Active bills' / 'Ended bills' and the row content.
7. /bills/[id]: keeps `BillForm.svelte` (rename the option 'Every N weeks' to 'Every few weeks'; hide 'Pays off' when there is no credit or loan account). The update action returns `{ saved: true, touched }` with the plan dates; message 'Bill saved. Your {day} plan was updated too.' (one plan), 'Bill saved. {n} plans were updated too.' or 'Bill saved.'. 'End this bill today' becomes 'Stop this bill' with the confirm text of spec 4.7; 'Delete bill' stays with its confirm reworded to say 'items' and 'checked off'.
8. Calendar: src/lib/server/repo/calendar.ts adds `items: { lineId, label, amountMinor, dueDate, paycheckId, done }[]` = the user's lines with `kind != 'bill'` and a dueDate in the month (do not test `bill_id`: a deleted bill leaves it null). The page shows them as an accent dot on the day and an agenda row '{label} · {amount}' with the pill 'In your plan' linking to the plan. Wording: 'No bills due this month', 'Add a bill on this day', quick form with the tapped day as 'Next charge', submit 'Add bill', notice 'Added to your {day} plan.' with link 'See plan'. Legend and bill pills keep 'Not in a plan', 'Planned', 'Paid'.

Playwright edits
- e2e/planner.test.ts part 1 (lines 24-46): heading 'Bills & subscriptions'; expect the text 'Before each payday'; click 'Add a bill or subscription'; fill 'Name' Rent, 'Amount' 1200, 'Next charge' 2030-01-01; click 'Add bill'; expect a status containing 'Rent added'. Netflix: 15.49, 2030-01-09, open 'More options', 'Category' -> Subscriptions, expect 'Pays off' to have value ''; 'Add bill'. The row assertions (lines 48-57) and the edit-page steps stay; 'Bill saved' still matches.
- part 3 lines 216-217: heading 'Bills & subscriptions' and the text 'Before each payday'; the 'no Rent or Netflix in main' check stays valid because the suggestion chips only render inside the opened form.
- e2e/calendar.test.ts lines 29-38: button 'Add a bill on this day'; expect the radio 'Every month' checked and 'Next charge' to have value 2030-01-16; fill 'Name' Gym and 'Amount' 100; click 'Add bill'; status contains 'Added to your Thu, Jan 3 plan'.

Not in this milestone: setup, navigation.

**Files:** src/lib/components/QuickBillForm.svelte, src/lib/components/BillForm.svelte, src/lib/components/DueBills.svelte, src/lib/components/PlanSheet.svelte, src/lib/server/bill-actions.ts, src/lib/server/bill-actions.test.ts, src/lib/server/forms.ts, src/lib/server/forms.test.ts, src/lib/server/paycheck-actions.ts, src/lib/server/paycheck-actions.test.ts, src/lib/server/repo/calendar.ts, src/lib/server/repo/calendar.test.ts, src/routes/(app)/bills/+page.svelte, src/routes/(app)/bills/+page.server.ts, src/routes/(app)/bills/[id]/+page.svelte, src/routes/(app)/bills/[id]/+page.server.ts, src/routes/(app)/calendar/+page.svelte, src/routes/(app)/calendar/+page.server.ts, e2e/planner.test.ts, e2e/calendar.test.ts

**Acceptance:**

- On /bills at 390x844 the form shows Name, Amount, Next charge, the Repeats chips and the 'Add bill' button without scrolling; entering Gym membership, 100 and Mon Dec 7 saves a monthly bill on the 7th paid from the paycheck account.
- With an open Dec 4 plan that has $0 left, adding Netflix $15 due Dec 8 on /bills shows 'Netflix added. Due Tue, Dec 8, so it's in your Fri, Dec 4 plan. That plan is now $15.00 over.'
- On the home draft with no bills, 'Add a bill or subscription' opens the form in place; after saving, the amber card lists the bill and the amount left drops, without leaving home and without creating a plan.
- A bill due after the next payday reports 'Next due ... You'll see it when you plan that paycheck.' and changes no plan.
- Editing a bill's amount says which plan was updated; the false 'keep the old amount' sentence is gone.
- 'Stop this bill' asks for confirmation; bill rows on /bills no longer carry End or Delete.
- Mom's gift dated Mon Dec 7 shows on the calendar on Dec 7 with 'In your plan'.
- Each repeat choice produces the right schedule: a monthly bill created on Jan 31 is due Feb 28; 'Every 2 weeks' recurs 14 days apart; 'Just once' has one due date.
- check, lint, unit tests and the full Playwright suite pass.

**Tests to update:**

- e2e/planner.test.ts: part 1 lines 24-46; part 3 lines 216-217
- e2e/calendar.test.ts: lines 29-38
- src/lib/server/forms.test.ts: parseQuickBillForm for all five repeats
- src/lib/server/bill-actions.test.ts (new): default account order, result summary including an over-planned plan, another user's account refused
- src/lib/server/paycheck-actions.test.ts: addBill
- src/lib/server/repo/calendar.test.ts: dated one-off items listed, bill lines and other users' items excluded

## M5 Setup asks for payday and subscriptions first; balances become optional; the main tabs wait for setup

Goal: a new person answers when and how much they are paid, adds the things that charge them, and lands on the paycheck sheet with the warning already showing. Read spec 4.6. M1-M4 are merged: home shows a draft for the first payday on or after the schedule's anchor date, bills use the quick form, `createBill` exists in src/lib/server/repo/bills.ts.

1. src/lib/server/onboarding.ts: `OnboardingInput` gains optional `bills?: { name: string; amountMinor: number; nextDate: string }[]`. `validate` checks each (name not empty, amount a positive safe integer, `isDate(nextDate)`; messages 'Enter an amount for {name}' and 'Pick the next charge date for {name}'). In `completeOnboarding`, after the accounts and the pay schedule and inside the same transaction, create each with `createBill(t, userId, { name, amountMinor, frequency: 'monthly', dayOfMonth: <day of nextDate>, startDate: nextDate, accountId: checkingId })`. Everything stays atomic and a second call is still refused.
2. src/lib/server/forms.ts `parseOnboardingForm`: read a hidden JSON field `bills` (`[{ name, amount, nextDate }]`) with the existing `jsonRows`; skip rows without a name; a named row with an unparseable amount throws 'Enter an amount for {name}'. The checking name still defaults to 'Checking' and an empty balance to 0, so leaving the optional section closed needs nothing else.
3. src/routes/(app)/welcome/+page.svelte: rebuild in the order of spec 4.6 with its exact wording. Card '1. Your pay': date field named `anchorDate` labelled 'When is your next payday?' (empty, required); amount field named `amount` labelled 'How much do you get paid?'; 'How often?' as four radio chips named `frequency` (weekly, biweekly default, semimonthly, monthly) with the labels 'Every week', 'Every 2 weeks', 'Twice a month', 'Once a month'; semimonthly reveals the two existing day fields. Card '2. What comes out regularly?': suggestion chips add a row with the name filled; each row has inputs with the accessible names 'Bill name', 'Bill amount', 'Next charge date' and a remove button; '+ Add another'; the rows post as the hidden `bills` JSON. Then a closed `<details>` with the summary 'Add what's in your accounts (optional)' holding the existing checking, savings and debt fields with their current labels ('Checking account name', 'Checking balance', '+ Add savings account', 'Savings account name', 'Savings balance', '+ Add debt', 'Debt name', 'Debt type', 'Amount owed'). Button 'Finish setup'. At the bottom a link 'Settings' with class `md:hidden`. The action still redirects to `/`.
4. src/routes/(app)/+layout.server.ts: take `url`; when `needsOnboarding(db, userId)` is true and the path is `/`, `/bills`, `/calendar` or starts with `/paychecks`, redirect 303 to `/welcome`. Leave every other route alone on purpose: the e2e admin creates invites, signs out and adds an account before any setup. Remove the same redirect from src/routes/(app)/+page.server.ts.
5. src/routes/(app)/+layout.svelte: do not render `TabBar` when the path is `/welcome`. Keep the desktop header as it is.
6. src/routes/(auth)/signup/+page.svelte: the title is always 'Create your account'.
7. src/routes/(app)/settings/pay stays unchanged (its labels are asserted by the second onboarding test).

Playwright edits
- e2e/onboarding.test.ts test 1: after landing on /welcome fill 'When is your next payday?' with 2030-01-03 and 'How much do you get paid?' with 2000, check the radio 'Every 2 weeks'; click the chip 'Phone', fill 'Bill amount' 40 and 'Next charge date' 2031-06-15 (outside every window later specs use); open 'Add what's in your accounts (optional)' and fill the checking, savings and debt fields exactly as today (Main checking 1000, Emergency 250, Visa credit 300); click 'Finish setup'. Then: URL `/`, the button 'Plan this paycheck' visible, the title 'Thu, Jan 3, 2030 paycheck', the text 'Nothing is due before Thu, Jan 17, 2030.'; balances read on /accounts as now; /bills lists Phone. Test 2 is unchanged.
- e2e/auth.test.ts line 21: heading 'Create your account'. Line 15 ('Finish setup') stays.
- e2e/planner.test.ts: no change expected (rows are filtered by name; the Phone bill is due in 2031).

Not in this milestone: navigation and wording clean-up.

**Files:** src/routes/(app)/welcome/+page.svelte, src/routes/(app)/welcome/+page.server.ts, src/lib/server/onboarding.ts, src/lib/server/onboarding.test.ts, src/lib/server/forms.ts, src/lib/server/forms.test.ts, src/routes/(app)/+layout.server.ts, src/routes/(app)/+layout.svelte, src/routes/(app)/+page.server.ts, src/routes/(auth)/signup/+page.svelte, e2e/onboarding.test.ts, e2e/auth.test.ts

**Acceptance:**

- A new user who enters payday Fri Dec 4, $1,000, 'Every week', taps the Gym chip, types 100 and picks Mon Dec 7, then taps 'Finish setup', lands on home showing 'Payday tomorrow', '$900.00' left to spend and the gym in the amber card; that is 3 taps and 4 typed or picked values on one screen, with no balance, debt, category or account asked.
- Leaving the accounts section closed creates one 'Checking' account at $0 and the pay schedule; opening it and filling it works exactly as before.
- On a 390x844 phone the first screen of /welcome shows the three pay questions; the tab bar is not drawn; a 'Settings' link is at the bottom.
- Before setup, /, /bills, /calendar and /paychecks/new all go to /welcome; /settings, /accounts and /admin/invites still open.
- A bill row with a name but no amount is refused with 'Enter an amount for Gym' and nothing is created.
- Sign-up is titled 'Create your account' for the first user too.
- check, lint, unit tests and the full Playwright suite pass.

**Tests to update:**

- e2e/onboarding.test.ts: test 1 rewritten (details in the brief); test 2 unchanged
- e2e/auth.test.ts: line 21
- src/lib/server/onboarding.test.ts: bills are created against the new checking account; a bad bill rolls everything back; the second call is still refused
- src/lib/server/forms.test.ts: 'parses onboarding with JSON rows' gains the bills field and the skipped empty row

## M6 Navigation, one vocabulary, and documentation

Goal: the tab bar and header show what the owner uses, the remaining ledger words leave the planning path, and the handoff document matches the app. Read spec sections 2, 3 and 7. M1-M5 are merged; no behaviour changes here.

1. src/routes/(app)/+layout.svelte: `tabs` = Plan (`/`), Bills (`/bills`), Calendar (`/calendar`). The phone More list, in order: 'All paychecks' (`/paychecks`), 'Balances' (`/accounts`), 'Pay schedule' (`/settings/pay`), 'Settings' (`/settings`), 'Invites' (`/admin/invites`, admin only), then a group headed 'Advanced': 'Transactions', 'Import', 'Rules', 'Reports', 'Categories' (`/categories`). Desktop header: plain links 'Plan', 'Bills', 'Calendar', 'Balances', 'Settings', 'Invites' (admin), then a `<details>` menu 'More' with the five Advanced links, so the header stays on one row at 768px and up. 'Settings' and 'Invites' must remain plain visible links: e2e/helpers.ts, backup.test.ts and auth.test.ts look for them. `isActive`: 'Plan' is active on `/` and on `/paychecks/*`; `/settings/pay` must not also highlight 'Settings' in the More list (match the longest prefix).
2. src/lib/components/TabBar.svelte: `grid-cols-4`; the More list accepts an optional group heading and closes after navigation as today.
3. Titles: src/routes/(app)/accounts/+page.svelte h1 'Balances' (the page's forms and labels stay, import.test.ts uses 'Add account', 'Name', 'Create account'). src/routes/(app)/settings/+page.svelte: order the cards Pay schedule, Account (with Sign out), Passkeys, then Bank sync and Categories under a small heading 'Advanced', then Delete my account.
4. Vocabulary pass (spec section 2) on every string the planning path can show:
- src/lib/server/repo/paychecks.ts ValidationError texts: 'Give this item a name', 'Uncheck this item before editing it', 'Uncheck this item before removing it', 'Uncheck everything on this paycheck before deleting it', 'That transaction is reconciled, so it can't be unchecked', 'Unknown kind of item', 'This item's account no longer exists', 'Item not found'.
- src/routes/(app)/reports/+page.svelte: 'assigned' -> 'planned', 'Unallocated' -> 'Left to spend', 'ticked off' -> 'done'.
- src/routes/(app)/calendar/+page.svelte and any leftover 'charge' wording -> 'bill'.
- src/routes/(app)/categories/+page.svelte: the back link reads '← Settings' and goes to /settings.
- Search src/routes and src/lib/components for 'allocat', 'Untick', 'ticked', ' line', 'Pay date', 'Take-home' and fix what the planning path shows; leave /settings/pay labels ('Pay frequency', 'Take-home pay', 'Next payday', 'Paid into') because onboarding.test.ts test 2 asserts them, and leave code identifiers alone.
5. Docs: update docs/HANDOFF.md (section 1 description, section 2 decisions: the plan is created from a preview on home, leftover money is 'left to spend', checking off is a separate mode, bills sync rules of spec 5.5; section 3 architecture map: PlanSheet, SummaryBar, DueBills, AddRow, CheckOffList, QuickBillForm, pickHomeView, paydayToPlan, draftPaycheck, the removed /paychecks/new form; the gotcha line now names `left-to-allocate`, `data-testid="plan"` and the 'Bills due' / 'Plan checklist' list names) and docs/go-live.md step 5 (first sign-in asks for payday and bills; balances are optional). Commit docs with the code, not with [skip ci].

Playwright edits
- e2e/onboarding.test.ts line 53: `getByRole('link', { name: 'Plan', exact: true })` has `aria-current="page"`.
- Any `toThrow` text in unit tests that changed in item 4.
- Everything else should pass untouched; if a locator now matches two links, add `exact: true` instead of renaming the link.

Not in this milestone: anything listed in spec section 8.

**Files:** src/routes/(app)/+layout.svelte, src/lib/components/TabBar.svelte, src/routes/(app)/accounts/+page.svelte, src/routes/(app)/settings/+page.svelte, src/routes/(app)/reports/+page.svelte, src/routes/(app)/calendar/+page.svelte, src/routes/(app)/categories/+page.svelte, src/lib/server/repo/paychecks.ts, src/lib/server/repo/paychecks.test.ts, docs/HANDOFF.md, docs/go-live.md, e2e/onboarding.test.ts

**Acceptance:**

- Phone tab bar shows exactly Plan, Bills, Calendar, More in four equal slots; More lists All paychecks, Balances, Pay schedule, Settings, Invites (admin), then Advanced with Transactions, Import, Rules, Reports, Categories.
- The desktop header is one row at 768px, 900px and 1280px; Settings and Invites (admin) are visible links; the Advanced pages open from the More menu.
- Every existing route still opens by URL and by a link somewhere in the navigation, including /reports, /transactions, /import, /rules, /categories and /settings/bank.
- Searching the rendered home, plan, bills, calendar and welcome screens finds none of: allocate, allocated, Over-allocated, ticked off, Untick, Partly confirmed, charge, 'Pay date', 'line'.
  - Intended exceptions for 'charge' (spec 4.5 to 4.7 dictate them and the e2e tests assert them): the verb in "What charges you regularly, and when." and "Add the things that charge you regularly: ..." on /bills and in "Bills and subscriptions that charge you on a schedule. ..." on /welcome, and the field label "Next charge" / "Next charge date" in the bill forms, with the two refusals that name that field ("Pick the next charge date", "Stops after can't be before the next charge"). 'charge' as a noun for a bill is not used anywhere else.
- docs/HANDOFF.md describes the sheet, the new functions and the strings tests rely on.
- check, lint, unit tests and the full Playwright suite pass.

**Tests to update:**

- e2e/onboarding.test.ts: line 53 ('Paychecks' becomes 'Plan', exact)
- src/lib/server/repo/paychecks.test.ts: toThrow texts that contain 'Untick' or 'line' (for example lines 372 and 375)
- src/lib/server/paycheck-actions.test.ts: any asserted error text changed by the vocabulary pass

