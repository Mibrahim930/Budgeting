# Paycheck sheet: amendments from the design review

These are binding. Where one conflicts with spec.md or build-plan.md, the amendment wins. Each names the milestone that must carry it.

## A1 (major) — applies in M1

**Problem.** Data safety: editing or deleting a bill still rewrites every past plan that was never checked off, and the redesign makes checking off optional, so that is nearly every plan. M1 only stops bills being added to ended plans; refresh and removal are not gated.

**Evidence.** /home/user/Budgeting/src/lib/server/repo/bill-sync.ts lines 39-68 loop over all of the bill's planned lines in any plan, deleting or refreshing them with no window check. deleteBill (/home/user/Budgeting/src/lib/server/repo/bills.ts lines 167-181) deletes the bill's planned lines in all plans. M1.C(2) gates only "New occurrences". Consequences: a gym price change from $100 to $110 in March rewrites the December plan (line amount equals previous.amountMinor, so it is refreshed). Moving the due day from the 7th to the 15th deletes the gym item from every old plan (isOccurrence is false) and, under the new rule, never re-adds it. "Delete bill" (kept in M4) strips the bill from all history. Spec principle 4 and section 4.3 ("never opens by itself") mean most plans stay 'planned' forever, so "left to spend" on /paychecks changes retroactively.

**Required fix.** In syncBillIntoPlans, skip both refresh and removal for lines whose plan has windowEnd <= today. In deleteBill, delete planned lines only in plans with windowEnd > today and leave the rest (the bill_id foreign key is already ON DELETE SET NULL, and spec section 6 already defines a bill item as kind = 'bill'). Add unit tests for an ended, unticked plan surviving a bill amount change, a due-day change and a bill delete. Reword the Stop and Delete confirms to say past paychecks are kept.

## A2 (major) — applies in M1 (repo function) and M2/M3 (UI)

**Problem.** Warning hole: bills due between today and payday that are in no plan (the "gap" list) are shown only on a draft. They disappear from home the moment the person taps "Plan this paycheck", which is the one thing the screen asks them to do.

**Evidence.** Spec 4.1 item 5 has the gap variant; spec 4.2 item 4 (plan mode) has none; the 5.4 row "Planned, before payday..." lists no gap. M1.B.3 computes dueBeforePayday only inside draftPaycheck. pickHomeView then leads with the ahead plan (5.3: "With no current, nextUp leads"). Example: a new user finishes M5 setup on Mon Nov 30 with payday Fri Dec 4 and a phone bill due Wed Dec 2. The draft shows "Also due before this paycheck arrives"; after the tap the Dec 4 plan leads and the phone bill is nowhere on home. The same happens to the owner on Thursday for a bill due Thursday.

**Required fix.** Extract the gap query into its own repo function (bills in no plan with today <= due < payday) and show the same amber line on a lead plan whose date is after today, and on the home row for an ahead plan. Keep it read-only with a link to the bill: an out-of-window bill item would be removed again by bill-sync.ts line 54 and by the new updatePaycheck sync. Add a unit case and an M2 acceptance line: "after Plan this paycheck, a bill due before payday is still listed".

## A3 (major) — applies in M2 (UI and action)

**Problem.** The pinned "Paycheck amount" field autosaves on change even after "Paycheck received" is checked, which silently rewrites the recorded income transaction and the account balance from Plan mode. This breaks the hard rule that planning moves no money.

**Evidence.** Spec 4.2 item 3: "the amount saves on change"; 4.3 item 5: "The summary bar stays". updatePaycheck (/home/user/Budgeting/src/lib/server/repo/paychecks.ts lines 143-170) updates the income transaction when the amount or date changes. /home/user/Budgeting/src/lib/server/repo/paychecks.test.ts lines 338-346 assert the checking balance moves to the new amount. The spec locks done rows ("plain amounts") but not the paycheck itself. Today the same edit needs an explicit Save button on a separate form.

**Required fix.** When incomeConfirmed is true, render the amount in SummaryBar as plain text with "Received", and make "Payday" read-only under "Edit dates or note"; the person unchecks "Paycheck received" first. Enforce it in the shared updatePaycheck action too (ValidationError when income is confirmed and amount or date differ) and add an action test.

## A4 (major) — applies in M3

**Problem.** M3 cannot go green as briefed: three planner.test.ts assertions break that the brief does not list, and one it explicitly calls "unchanged".

**Evidence.** (a) projectedAfter is page.getByRole('row')... (/home/user/Budgeting/e2e/planner.test.ts lines 89-93, used at 150-152 and 169). M3 item 6 turns ProjectedBalances into a closed <details>. I ran a Playwright check (/tmp/claude-0/-home-user-Budgeting/6ffee284-2252-5d70-b41b-20b21d29915a/scratchpad/walk/agents/details-check.js): getByRole finds 0 rows inside a closed <details> and 1 once opened. (b) Line 119, 'due Jan 9 · Subscriptions', is PaycheckPlan's subText (/home/user/Budgeting/src/lib/components/PaycheckPlan.svelte lines 40-48). M3 deletes that component and Plan mode shows the day as 'Wed, Jan 9' with no category. (c) M2 adds "Netflix row contains 'In this plan'" but says that text exists "in this milestone"; in M3 bill rows become name / day / amount input.

**Required fix.** Add to the M3 Playwright edits: click the 'After this plan' summary before each projection check (after every goto), or change projectedAfter to getByTestId only; replace line 119 with a check on the 'Bills due' row (Netflix, 'Wed, Jan 9'); replace the 'In this plan' assertion with getByLabel('Amount for Netflix') having value 15.49.

## A5 (major) — applies in M1 (helper), M4 and M5 (strings)

**Problem.** The "add the year when it is not this year" rule has no owner and the e2e strings contradict each other, so either M4 or M5 fails whichever way it is built.

**Evidence.** Spec section 4 states the rule. dayLabel (/home/user/Budgeting/src/lib/planner/describe.ts lines 20-24) prints no year, and no milestone changes it or adds a helper. M5's e2e expects 'Thu, Jan 3, 2030 paycheck' and 'Nothing is due before Thu, Jan 17, 2030.' M4's e2e expects 'Added to your Thu, Jan 3 plan' for the same 2030 plan; with the rule applied that string becomes '...Jan 3, 2030 plan' and toContainText fails. M5's file list has none of PlanSheet.svelte, DueBills.svelte or describe.ts, where the change would have to be made.

**Required fix.** In M1 add a pure dayLabelFor(date, today) to describe.ts with a test table, and say that every sentence in spec section 4 uses it. Then fix the expected strings: M4 calendar notice 'Added to your Thu, Jan 3, 2030 plan', and re-check 'by Mon, Jan 7' and 'Bill saved. Your {day} plan...' against the rule. Pass today from the server so SSR and the browser agree.

## A6 (minor) — applies in M5

**Problem.** M5 breaks planner.test.ts part 1, although the M5 brief says "no change expected".

**Evidence.** M5's rewritten onboarding test gives the friend a Phone bill before planner.test.ts runs. M4 makes part 1 assert the text 'Before each payday', which spec 4.7 defines as the /bills empty state. The current equivalent is rendered only when data.bills.length === 0 (/home/user/Budgeting/src/routes/(app)/bills/+page.svelte lines 110-115), so with the Phone bill present it is not shown.

**Required fix.** In M5, drop that assertion from part 1 (the admin check in part 3 keeps covering the empty state) or assert the permanent sub-text 'What charges you regularly, and when.' Also expect the 'Active bills' list to already hold Phone.

## A7 (minor) — applies in M2

**Problem.** "Plan with no next payday" trap: clearing the "Next payday" field under "Edit dates or note" will store null, doubling a weekly plan's window to 14 days.

**Evidence.** M2 says parsePaycheckPatch "returns only the fields present". updatePaycheck maps a present-but-empty nextDate to null (/home/user/Budgeting/src/lib/server/repo/paychecks.ts line 139) and windowEnd falls back to date + 14 (lines 77-78). Today's parser maps '' to undefined, meaning unchanged (/home/user/Budgeting/src/lib/server/forms.ts, parsePaycheckForm). With M1's new sync the plan then pulls in next week's bills, and paydayToPlan treats next Friday as already planned and never offers it.

**Required fix.** Specify it: an empty nextDate in the patch means "recompute from the schedule" (nextPayday(schedule, date), else +14) or is rejected with 'Pick your next payday'. Make the field required in the form and add a forms test and a repo test.

## A8 (minor) — applies in M1

**Problem.** M1 dated items: an amount-only edit can erase the item's day unless updateLine explicitly carries dueDate through, and no test covers it.

**Evidence.** updateLine rebuilds the input from picked fields and has no dueDate pick (/home/user/Budgeting/src/lib/server/repo/paychecks.ts lines 365-372); resolveLine returns dueDate from that input. The row amount field posts only `amount`. M1's acceptance only checks "saved with dueDate ... reads back with it".

**Required fix.** State in M1.B.4 that updateLine uses pick('dueDate', line.dueDate). Add a test: a spending line with dueDate, patched with {amountMinor} only, keeps its date; patched with dueDate '' it clears.

## A9 (minor) — applies in M2 and M3

**Problem.** The ease claims ("one screen, 6 taps", "everything down to the button fits") hold only for the one-bill demo and are not protected by acceptance tests.

**Evidence.** Spec 4.1 puts "Plan this paycheck" below a list with one row per due bill; the M2 acceptance checks it "when one bill is due", while setup offers five bill chips and a monthly-paid person sees a whole month of bills. Step 3 of the walk-through has no tap on "What's it for?" because focus is set in script after the async Add; iOS Safari normally does not raise the keyboard for focus set outside a tap (platform behaviour, not testable in this repo's Chromium runs), so the real count is likely 7. After tap 1 the form does a full 303 navigation, and the add row sits below the bar, switch, amber card and "Your plan"; no M3 acceptance checks it is reachable without scrolling. The "When?" chips are 14 for the default "Every 2 weeks" schedule, not the 7 shown.

**Required fix.** Move the primary button directly under the summary bar on a draft, or collapse bills after three with "and 2 more, $X". Add acceptance at 390x844 with five bills due, and one that the add row's fields are in view after "Plan this paycheck". Check the flow once on a real iPhone before quoting a tap count. Cap the day chips at 7 plus "Later...".

## A10 (minor) — applies in M1

**Problem.** Sections 5.2 and 5.3 leave two cases undefined: what makes `alternative` a "real candidate", and a person with no pay schedule who has a plan ahead.

**Evidence.** The 5.2 text says only "when it is a real candidate". The table implies the next payday is the alternative only when the offered one is late (Fri Dec 4 row: none; Sat Dec 12 row: Dec 18), but M1 says to implement "exactly as spec 5.2". Without a schedule, the target is a draft dated today unless a current plan exists; with only a plan ahead, nextUp is today's draft (0 days away), so it leads every day with the eyebrow "Payday today" and the plan they made is demoted to a row.

**Required fix.** Write the alternative rule out: when the last payday is offered late, the alternative is the next unplanned payday; when the next payday is offered, the alternative is the last payday if it is on or after the anchor, unplanned and has no later plan; otherwise null. For no-schedule users, make the target null whenever any plan is current or ahead, and use the eyebrow "No pay schedule yet" on the today draft. Add both as table rows.

## A11 (minor) — applies in M2

**Problem.** startPlan has three loose ends: a failed submit on /?plan=... loses the draft, a double submit can create duplicate plans, and the server-chosen deposit account can be an archived or debt account.

**Evidence.** The draft is "one plain POST form to ?/startPlan"; that action URL replaces the query string, so without enhance a failure re-renders `/` without ?plan= and shows the error on a different sheet. Two plans on one date are allowed (/home/user/Budgeting/src/lib/server/repo/paychecks.test.ts line 295). suggestNextPaycheck returns schedule.depositAccountId unchecked, else listAccounts()[0], which can be a credit card (/home/user/Budgeting/src/lib/server/repo/paychecks.ts lines 782-783 and 807); the old form filtered to non-debt accounts and M2 removes that choice.

**Required fix.** Use use:enhance and set the action to ?/startPlan&plan=...&next=... . In startPlan, if a plan is already dated that day, redirect to it instead of creating another. Pick the account with the M4 rule (deposit account if not archived, else first checking, else first non-debt, else 'Add an account first'), moved into M2.

## A12 (minor) — applies in M2 (list limit), M3 (Savings chip), M4 (fourth message)

**Problem.** Smaller spec-versus-brief mismatches that will surface during the build: the /paychecks list limit, the Savings chip rule, and the bill-added message for a fully checked plan.

**Evidence.** (a) M2 acceptance says "/paychecks lists every plan" but listPaychecks defaults to limit 24 (/home/user/Budgeting/src/lib/server/repo/paychecks.ts line 713). (b) Spec 4.2 item 6 shows chips for savings-type accounts and a 'Savings' chip "even when none exists"; M3 item 3 shows every non-debt account and adds 'Savings' only when there is none, so someone with a second checking or cash account never gets it. (c) Spec 4.5's third message ("You'll see it when you plan that paycheck") is also what a bill gets when its date falls in a plan that is fully checked off (sync skips confirmed plans), while that plan's amber card says "isn't in this plan".

**Required fix.** (a) Pass a high limit on /paychecks or page it. (b) Use one rule: chips for savings-type accounts, plus 'Savings' when no savings-type account exists; put other non-debt accounts behind "Another account". (c) Add a fourth message: "Due {day}, inside your {day} plan, which is already checked off. Add it there if you still need to pay it." with a link.


## A13 (carried from the first milestone's verification) — applies in M2

Every day printed on home (eyebrow, title, card headings, rows) uses `dayLabelFor(date, data.today)` from `src/lib/planner/describe.ts`, so a payday in another year shows its year. The old sentences "Your next payday looks like …" and "Bills before …" still use `dayLabel`; M2 replaces them.

M2 also decides and tests the lower bound of the "also due before this paycheck arrives" line on a plan that is still ahead (`billsDueBeforePayday`), so it never repeats bills that an earlier unplanned payday's draft already lists.

## A14 (carried) — applies in M4

"Stop this bill" gets a confirmation, and its text must say that past paychecks keep the bill (ended plans are no longer changed by a bill edit, stop or delete). The spec 4.7 wording "It will be removed from plans you haven't checked off" is replaced by: "Stop {name} after today? It will be removed from plans you haven't checked off yet. Past paychecks keep it."

The "Bill saved" message is driven by `updateBill`'s `touched` list: "Bill saved. Your {day} plan was updated too." when one plan changed, "Bill saved. {n} plans were updated too." for more, and plain "Bill saved." when none did.

## A15 (carried) — applies in M6

The documentation pass replaces every mention of the deleted `pickHomePaycheck` with `pickHomeView` / `pickCurrentPlan`, and rewrites docs/HANDOFF.md sections 1 to 3 and 6 for the new home sheet.

## A16 — applies in every milestone

Commit subjects describe the change in plain words and never contain milestone or amendment ids ("M2", "A7").

## A17 (carried from the second milestone's verification) — applies in M3

- The pinned summary bar must stay pinned to the very end of the phone page: make it a direct child of the element that spans the whole sheet (or move "After this plan", "Other paychecks" and "Edit dates or note" inside the same sticky container). Today it slides away once those sections are in view.
- A refused amount ("Enter the pay amount") is shown inside the pinned bar, under the amount field, so it is visible however far the page is scrolled.
- In the thin bar, the "for bills" segment uses the warning (amber) tone and the "planned" segment the accent tone. Red is used only when the plan is over.
- The "Paycheck received" row in check-off mode must not wrap its title or sub-text awkwardly at 390px: it has no amount field or ✕, so it should not reserve their columns.
- A bill in no plan that is due between a plan's window end and the next scheduled payday (possible after someone shortens "Next payday") is counted on the next-payday row of "Other paychecks" and listed by the gap line, so it is never shown nowhere.
- `billsDueBeforePayday` looks back at most 14 days before the payday in every case, including a schedule whose first payday is far in the future. Add a unit case with the anchor three years ahead.

## A18 (carried) — applies in M6

- The cancelled-confirm bug fixed on plans and bills (`use:enhance` combined with an `onsubmit` that calls `preventDefault`, so "Cancel" still submits) is also in `src/routes/(app)/categories/+page.svelte` (archiving a group or a category) and `src/routes/(app)/settings/bank/+page.svelte` (Disconnect). Fix both the same way (confirm inside `use:enhance`, call `cancel()`), with a test for each where practical.
- `src/routes/(app)/reports/+page.svelte` links "Plan one" to `/paychecks/new`; point it at `/`.

## A19 (carried from the third and fourth milestones' verification) — applies in M6

Small finishing items, each with a test where practical:

- A negative amount typed into a plan row or the add row is refused with "Enter an amount", like other unreadable input. Today the sign is dropped and `-5` is saved as `5.00`.
- "Add" in the add row stays disabled until "How much?" is above zero, so a $0.00 item cannot be added by accident.
- A bill whose first charge is still ahead: its page must not say it "hasn't charged yet" (the form asked for the *next* charge, so the person may have paid it for years). Use: "{name}'s first due date here is {day}, so there is nothing to stop yet. Delete it if you don't need it."
- A refused "Add bill" on the home sheet must be visible on a phone: after a failure, bring the error into view (it is currently above the viewport, under the pinned bar, when "More options" is open).
- On the calendar at 390x844, opening "Add a bill on this day" must leave the "Add bill" button above the tab bar (use `revealAboveTabBar`, as the sheet does).
- When a bill is added from a plan that is already checked off, the message must not say "Add it there": on that plan's own page it ends "Tap 'Add it' above if you still need to pay it."
- After a confirmed "Stop this bill", show one notice, not two: only the green "Bill stopped. Nothing is due after today." until the page is opened again.

## A20 (carried from the final verification) — records two accepted exceptions

- The glossary replaces "charge" as a noun, but the word stays where spec 4.5 to 4.7 dictate it: as a verb ("What charges you regularly, and when.", "Bills and subscriptions that charge you on a schedule."), in the field label "Next charge" (on setup, read out as "Next charge date"), and in the refusals that name that field ("Pick the next charge date", "Pick the next charge date for {name}", "Stops after can't be before the next charge").
- On a phone, `/paychecks` (All paychecks) lights "All paychecks" under More, while `/paychecks/<id>` lights "Plan", because it is the same sheet as home (spec section 3).

## A21 (from the final review) — behaviour decided while finishing the branch

- **Pay that comes late.** A scheduled payday also counts as planned when a plan is dated up to 3 days after it and before the next scheduled payday (`paydayPlanned`, `PAYDAY_SLIP_DAYS` in `src/lib/planner/payday.ts`). Someone paid a day late who plans on the day the money came is not offered a second plan for the scheduled day; bills due between the two show on that plan's "also due before this paycheck arrives" line. This adds to the definition in spec 5.1.
- **A next payday at most a year after the payday.** A plan's next payday more than 366 days out is refused ("Pick a next payday within a year of this payday"), and a `?next=` that far out is ignored, so a year typo cannot pull years of bills into one plan.
- **A pay schedule change with plans in place.** `/settings/pay` lists each plan still running whose dates no longer match the schedule ("Your {day} plan still runs to {day}. Move it to {day} to {day}?") with a one-tap "Move it", which edits the plan's dates as "Edit dates or note" does (spec 5.5). A plan still ahead and not received moves to the nearer payday; any other keeps its payday and takes the schedule's next payday.
- **Twice a month.** The payday typed must fall on one of the two days ("Your payday is on the 31st, so one of the two days must be 31."); setup fills the two days from the payday until the person edits them.
- **A paid bill whose day then moves** is not added to a plan a second time: a checked-off item stands for the due date nearest to it.
- **Removing an item** says "Removed {name}, {amount}." with an Undo that adds it back.
