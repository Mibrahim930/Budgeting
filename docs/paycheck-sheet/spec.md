# Paycheck sheet: final spec

Baseline: repo at commit 515daae. The screens start from the one-screen "Payday Sheet" proposal. The build order and the habit of reshaping existing components come from the "subtract" proposal. Three behaviours come from the guided proposal: bills follow a plan when its dates change, every bill or check-off action says what it did, and a one-tap alternative when the app offers the wrong payday.

The owner's example on the finished app (Thursday Dec 3, paid $1,000 Friday Dec 4, gym $100 on the 7th already saved, a Savings account exists):

0. Open the app. With no taps, home reads "Payday tomorrow", "Fri, Dec 4 paycheck", "$900.00 left to spend of $1,000.00", and an amber card "Due before your next payday (Fri, Dec 11)" listing "Gym membership · Mon, Dec 7 · $100.00". Nothing is saved yet.
1. Tap "Plan this paycheck" (tap 1). The plan is saved with the gym in it; same screen.
2. Tap the "Savings" chip (2), type 500, tap "Add" (3). The bar already showed "$400.00" while typing.
3. Type "Mom's birthday gift", tap "How much?" (4), type 100, tap "Mon 7" (5), tap "Add" (6).
4. Done: "$300.00 left to spend". No balance changed, nothing was checked off.

One screen, 6 taps, 3 typed values. Today: 3 screens, about 9 taps, 3 long scrolls, no date on the gift, no warning.

## 1. Principles

1. Home is one sheet for one paycheck. It answers "what is my next paycheck and what must it cover?" before any tap.
2. The person creates each plan with one button. Until then the sheet is a preview and nothing is written.
3. Planning never moves money. Checking things off is a separate mode on the same sheet, with a sentence saying what each tick did and an Undo.
4. Whatever is not planned is "left to spend". There is nothing to allocate to zero.
5. One word per thing (section 2). No category, account or "kind" questions while planning.
6. Nothing is deleted. Ledger features keep their routes and data and move under More.
7. No schema migration. Money stays integer cents, dates stay YYYY-MM-DD strings, every query stays scoped by userId.
8. Visual language unchanged: tokens in src/app.css, indigo accent, tab bar, existing card/row/pill classes. The amber card uses `bg-warning-tint` / `text-warning-ink`.

## 2. Glossary (use these words everywhere the planning path shows text)

| Word | Meaning | Replaces |
| --- | --- | --- |
| paycheck | the money that arrives on payday | |
| payday | the date | "pay date" |
| plan | the list of where one paycheck goes; verb "Plan this paycheck" | "New paycheck", "Create plan" |
| item | one thing in a plan | "line" |
| bill | anything that charges on a schedule, subscriptions included; page title "Bills & subscriptions" | "charge" |
| due | the day a bill takes the money; "due before your next payday" | "in this window" |
| planned / left to spend | | allocated, assigned, left to allocate, "Every dollar has a job" |
| Over by $50.00 | | Over-allocated |
| Done / Paid / Received | an item is Done, a bill is Paid, the paycheck is Received | ticked off, confirmed |
| Planned / In progress / All done | plan status, shown only in lists | Planned / Partly confirmed / Confirmed |
| Balances | the accounts page | Accounts, Net worth |

Code names (`paycheck_line`, `confirmLine`, test id `left-to-allocate`) do not change.

## 3. Navigation

Phone tab bar, four equal slots: "Plan" (`/`, also active on `/paychecks/*`), "Bills", "Calendar", "More".
More opens the existing popover: "All paychecks", "Balances", "Pay schedule", "Settings", "Invites" (admin only), then a small heading "Advanced" and "Transactions", "Import", "Rules", "Reports", "Categories".
Desktop header: "Plan", "Bills", "Calendar", "Balances", "Settings", "Invites" (admin) as plain links, then a "More" menu with the Advanced five. "Settings" and "Invites" must stay plain visible links (e2e helpers look for them).
The phone tab bar is not drawn on `/welcome`.

## 4. Screens

Dates print with `dayLabel` ("Fri, Dec 4"); add the year when it is not this year.

### 4.1 Home, paycheck not planned yet (the draft)

Top to bottom at 390px. Everything down to the button fits above the tab bar.

1. If the URL has `?plan=`, a link "‹ Back" to `/`.
2. Eyebrow: "Payday today" (0 days), "Payday tomorrow" (1), "Payday in 3 days" (2 to 6), "Next payday" (7 or more), "You were paid Wed, Dec 2" (late).
3. Title (h1): "Fri, Dec 4 paycheck".
4. Summary bar, pinned (`position: sticky; top: 0`, under the header on desktop). Left: label "Paycheck" and a large amount field showing "1000.00" (decimal keypad, accessible name "Paycheck amount", required). Right: "$900.00" (keeps `data-testid="left-to-allocate"`), "left to spend", "of $1,000.00". Under it a thin bar (bills / planned / left) and the caption "$100.00 for bills". All figures recompute in the browser on every keystroke. Negative: the figure turns red and the label reads "over".
5. Amber card, heading "Due before your next payday (Fri, Dec 11)". A list named "Bills due", one row per bill: "Gym membership" / "Mon, Dec 7" / "$100.00". A bill already in another plan reads "In your Fri, Nov 27 plan" (a link) and is not counted. Footer: "Set aside for bills: $100.00". Button "Add a bill or subscription".
   - No bills exist at all: neutral card "No bills or subscriptions yet. Add them once and you'll be warned here before every payday." with the same button.
   - Bills exist, none due: neutral line "Nothing is due before Fri, Dec 11."
   - Bills alone exceed the amount typed: red line "Bills due before Fri, Dec 11 come to $100.00. That is $50.00 more than this paycheck."
   - Gap (section 5.4): "Also due before this paycheck arrives and not in any plan: Phone · today · $40.00", plus a link "Open your Fri, Nov 27 plan" when a current plan exists.
6. Primary button, full width: "Plan this paycheck". Caption: "Nothing is saved until you tap this."
7. When the other payday is a candidate: "Planning Wed, Dec 9 instead?" (late draft) or "Got paid Fri, Dec 11 and didn't plan it? Plan that one". Both go to `/?plan=<date>`.
8. Closed section "Different dates?": "Payday" and "Next payday" date fields and a button "Show" (a GET to `/?plan=&next=`).
9. Other paychecks (4.10).

Without a pay schedule the existing "Set up your pay schedule" card stays above the sheet; the draft is dated today, covers 14 days and has an empty amount.

### 4.2 Home, paycheck planned (Plan mode)

1. Eyebrow: before payday as in 4.1; on payday "Payday today"; after it "Paid Fri, Dec 4 · next payday Fri, Dec 11".
2. Title "Fri, Dec 4 paycheck"; the note, if any, small underneath.
3. Summary bar as in 4.1; the amount saves on change. Caption "$100.00 for bills · $600.00 planned". Under it a two-way switch: "Plan" (selected) and "Check off 0/4".
4. Amber card "Due before your next payday (Fri, Dec 11)", list "Bills due":
   - a bill in this plan: name (a button), "Mon, Dec 7", amount field "100.00" (accessible name "Amount for Gym membership");
   - a due bill in no plan, the one real warning: "Gym membership, $100.00, is due Mon, Dec 7 and isn't in this plan." with button "Add it" (accessible name "Add Gym membership to plan");
   - a bill in another plan: "In your Fri, Nov 27 plan";
   - footer "Set aside for bills: $100.00"; button "Add a bill or subscription"; empty: "Nothing is due before Fri, Dec 11."
5. Heading "Your plan". Rows, dated ones first by date: "Mom's birthday gift" / "by Mon, Dec 7" / "100.00" / ✕; "Savings" / "to Savings" / "500.00" / ✕. Debt rows read "Visa" / "Visa payment". The name is a button (4.5), the amount saves on change (accessible name "Amount for {name}"), ✕ is "Remove {name}". No checkboxes in this mode. Checked-off rows show "Done ✓" or "Paid ✓" and plain amounts. Empty: "Nothing added yet."
6. Section "Add to plan":
   - chips, scrolling sideways: one per savings-type account by name ("Savings"; shown even when none exists, see 5.6), one per card or loan ("Visa"), one per due bill not in any plan ("Netflix $15.49", which adds it at once);
   - "What's it for?" (placeholder "e.g. Mom's birthday gift"), "How much?" (placeholder "0.00"), button "Add";
   - once a name is typed, "When? (optional)" with a chip for each day from payday to the day before the next payday: "Fri 4  Sat 5  Sun 6  Mon 7  Tue 8  Wed 9  Thu 10" (a date field when that is more than 14 days). Tapping a chosen chip clears it;
   - live hint under the amount: "$300.00 left after this" or "$50.00 over after this";
   - tapping a savings or debt chip selects it, fills the name and moves the cursor to "How much?". After "Add" the fields clear and the cursor returns to "What's it for?".
7. Leftover row (tonal, not editable): "Left to spend" "$300.00", sub-text "Stays in Checking. Nothing to do." Over: "Over by $50.00" and "You've planned $50.00 more than this paycheck. Lower an amount above."
8. Closed section "After this plan" with the summary "Checking $600.00 · Savings $750.00"; opens the existing Now / After table. Hidden while every balance is $0.
9. Other paychecks (4.10).
10. Closed section "Edit dates or note": "Payday", "Next payday", "Note", "Save", and "Delete this plan" (disabled with "Uncheck everything first." while anything is checked off). After a date change that moved bills: "Saved. Gym membership is now after your next payday and left this plan." / "Netflix is now before your next payday and joined this plan."

Desktop: two columns; the sheet on the left, items 8 and 9 on the right.

### 4.3 Check off mode (same sheet)

Reached only by tapping "Check off 0/4". It never opens by itself.

1. Note: "Tick each one when the money has really moved. This updates your balances." Before payday it adds "Payday isn't until Fri, Dec 4."
2. List named "Plan checklist". Each row: a 22px checkbox whose accessible name is the item name, then name, sub-text and amount as plain text. Only the box toggles. First row: "Paycheck received" / "into Checking · Fri, Dec 4" / "+$1,000.00".
3. After a tick, a status line with an Undo button: "Moved $500.00 from Checking to Savings." / "Recorded Gym membership, $100.00, from Checking, dated Mon, Dec 7." / "Added $1,000.00 to Checking, dated Fri, Dec 4." / "Marked done."
4. "Looks paid on Jan 10 · $15.49 — Link" and "linked" appear only here.
5. The summary bar stays; the switch reads "Check off 3/4".

### 4.4 Editing an item (tap its name; opens under the row)

- Item: "Name", "When?" chips with "No date" first (only for free-text items), "Save", "Remove from plan".
- Bill: "This changes only this paycheck." with a link "Edit the bill"; button "Skip this time"; text "It will still be due Mon, Dec 7, and you'll see a warning here until it's in a plan."
- A bad amount shows "Enter an amount" directly under that row and the old value comes back.

### 4.5 Add a bill or subscription (one form, used on the sheet, the Bills page, the calendar and in setup)

"Name" (placeholder "e.g. Rent, Gym, Netflix"), "Amount", "Next charge" (one date; today by default, the tapped day on the calendar), "Repeats" chips "Every month" (selected), "Every week", "Every 2 weeks", "Every year", "Just once". Closed "More options": "Paid from" (only with more than one non-debt account), "Category", "Pays off" (only when a card or loan exists), "Stops after". Button "Add bill". While the person has no bills, suggestion chips fill the name: "Rent  Phone  Gym  Netflix  Spotify".

Afterwards a status line says what happened:
- "Gym membership added. Due Mon, Dec 7, so it's in your Fri, Dec 4 plan." plus " That plan is now $15.00 over." when it is;
- on a draft that covers it: "Gym membership added. Due Mon, Dec 7, before your next payday.";
- otherwise: "Car insurance added. Next due Tue, Dec 15. You'll see it when you plan that paycheck."

### 4.6 Welcome (first run, one page, no phone tab bar)

Title "Let's set up your paydays". Intro: "Two quick things, then you can plan your first paycheck. Everything can be changed later."

Card "1. Your pay": "When is your next payday?" (date, empty; hint "Already paid this week? Pick the day you got it."), "How much do you get paid?" (hint "Your usual take-home amount. You can change it for any paycheck."), "How often?" chips "Every week", "Every 2 weeks" (selected), "Twice a month", "Once a month" (twice a month reveals today's two day fields).

Card "2. What comes out regularly?": "Bills and subscriptions that charge you on a schedule. You'll be warned about each one before payday." Chips "Rent  Phone  Gym  Netflix  Spotify" each add a row: "Bill name", "Bill amount", "Next charge date", ✕. Button "+ Add another". Hint: "Each one repeats every month; you can change that later under Bills. Skip this if you like."

Closed section "Add what's in your accounts (optional)": today's checking, savings and debt fields, unchanged. Left closed, a "Checking" account with $0 is created.

Button "Finish setup". It lands on home, which shows the draft for the payday just entered with the bills already listed. A small "Settings" link at the bottom, phone only (sign out lives there). Sign-up title: "Create your account" for everyone.

### 4.7 Bills & subscriptions (`/bills`), bill page, calendar

- `/bills`: title "Bills & subscriptions", sub-text "What charges you regularly, and when." with the "Calendar" link; button "Add a bill or subscription" opens the form of 4.5. Rows unchanged. "End" and "Delete" leave the rows. "Manage categories" is removed. Empty state: "Add the things that charge you regularly: rent, phone, gym, subscriptions, card payments. Before each payday you'll see the ones that come out before the next one."
- `/bills/[id]`: keeps the full form. Message "Bill saved. Your Fri, Dec 4 plan was updated too." (or "Bill saved."). Buttons "Stop this bill" (confirm: "Stop Gym membership after today? It will be removed from plans you haven't checked off.") and "Delete bill".
- `/calendar`: "No bills due this month", "Add a bill on this day", submit "Add bill", notice "Added to your Thu, Jan 3 plan." with link "See plan". Dated one-off items appear on their day with the pill "In your plan". "Plan it" on an expected payday opens `/?plan=<date>`.

### 4.8 Other paychecks, `/paychecks`, `/paychecks/[id]`, `/paychecks/new`

- On home, under the sheet, a compact card with at most two rows and a link "All paychecks": a plan row "Fri, Nov 27 paycheck · $120.00 left to spend ›" (or "Over by $15.00"); a not-yet-planned row "Next payday Fri, Dec 11 · $1,000.00 · 1 bill due, $15.49 · Plan it ›" (or "nothing due").
- `/paychecks` (new): title "All paychecks", the existing list (list name "All paychecks"), rows "Fri, Dec 4, 2026" / "$300.00 left to spend" or "Over by $15.00" / "$1,000.00", a status pill only when something is checked off; link "Plan another paycheck".
- `/paychecks/[id]`: the same sheet for any plan, with "← All paychecks" on top.
- `/paychecks/new`: no form; redirects to `/?plan=<date>` (and `&next=` when given). Old links keep working.

## 5. Behaviour rules

### 5.1 Definitions

T is today in the owner's timezone (5.7). For a paycheck with payday D, its next payday N is: the plan's saved `nextDate`; for a draft, the first scheduled payday after D (or the date typed under "Different dates?"); D + 14 days when neither exists. **A paycheck covers bills with D ≤ due date < N: a bill due on payday is included, a bill due on the next payday belongs to the next paycheck.** A payday counts as planned when some plan has `date ≤ payday < windowEnd`.

### 5.2 Which payday is offered (`paydayToPlan`, pure)

Let L be the last scheduled payday on or before T and P the first one after T.
- Offer L when all hold: L is on or after the schedule's anchor date (the "next payday" the person typed), L is not planned, no plan is dated after L, and T is nearer to L than to P (`T − L < P − T`). It is "late" when L < T.
- Otherwise offer the first not-planned payday on or after the later of T and the anchor date.
- The other one of the two is returned as `alternative` when it is a real candidate.
Without a schedule: today, covering 14 days.

Checked cases (weekly pay, anchor Fri Dec 4 2026 unless noted):

| Today | Plans | Offered | Late | Alternative |
| --- | --- | --- | --- | --- |
| Thu Dec 3 | none | Dec 4 → Dec 11 | no | none |
| Fri Dec 4 | none | Dec 4 → Dec 11 | no | none |
| Thu Dec 3 | Dec 4 | Dec 11 → Dec 18 | no | none |
| Sat Dec 12 | Dec 4 | Dec 11 → Dec 18 | yes | Dec 18 |
| Mon Dec 14 | Dec 4 | Dec 11 → Dec 18 | yes | Dec 18 |
| Tue Dec 15 | Dec 4 | Dec 18 → Dec 25 | no | Dec 11 |
| Thu Dec 3 (weekly, anchor Wed Nov 4) | none | Wed Dec 2 → Dec 9 | yes | Dec 9 |
| Thu Dec 3 (every 2 weeks, anchor Dec 18) | none | Dec 18 → Jan 1 | no | none |
| Thu Dec 3 (monthly on the 25th, anchor Oct 25) | none | Nov 25 → Dec 25 | yes | Dec 25 |
| Sat Dec 5 | one plan dated Dec 3 with next payday Dec 11 | Dec 11 → Dec 18 | no | none |
| 2026-12-03 (every 2 weeks, anchor 2030-01-03) | none | 2030-01-03 → 2030-01-17 | no | none |

### 5.3 What leads home (`pickHomeView`, pure, `PLAN_LEAD_DAYS = 2`)

- current: the latest plan with `date ≤ T < windowEnd`. ahead: the earliest plan dated after T. target: the result of 5.2 (none when there is no schedule and a current plan exists).
- nextUp: whichever of ahead and target has the earlier date.
- nextUp leads when it is a late draft or at most 2 days away. Otherwise current leads. With no current, nextUp leads. Check marks never matter. A plan whose window has ended never leads.
- The other candidates (current, ahead, target; at most two) are the rows of 4.8.
- `/?plan=<date>` overrides: that draft leads; if a plan is dated exactly that day, redirect to it.

Checked: Thu Dec 3 with nothing planned → draft Dec 4. Thu Dec 3 with Dec 4 planned → that plan, row for Dec 11. Mon Dec 7 and Tue Dec 8 → plan Dec 4. Wed Dec 9 → draft Dec 11, row for the Dec 4 plan. Old unticked Nov 27 plan plus a Dec 4 plan on Thu Dec 3 → plan Dec 4. Nov 27 plan fully checked, Thu Dec 3 → draft Dec 4, row for Nov 27.

### 5.4 The warning window, situation by situation

| Situation | Home leads with | Bills in the amber card | Also shown |
| --- | --- | --- | --- |
| Not planned, before payday (Thu Dec 3, payday Dec 4) | draft for D | every bill with D ≤ due < N (Dec 4 through Dec 10); counted unless already in another plan | gap: bills in no plan with max(T, payday before D) ≤ due < D (here Dec 3 only) |
| Not planned, on payday (Fri Dec 4) | draft for D | D ≤ due < N; a bill due today is included, one due on N is not | no gap |
| Planned, before payday, on payday or mid-cycle | that plan, until 2 days before the next not-planned payday | D ≤ due < N: rows in the plan, "isn't in this plan · Add it" for a bill in no plan, "In your … plan" otherwise | row for the next not-planned payday P2 with the count and total of bills in no plan due P2 ≤ due < the payday after P2 |
| Planned, next payday at most 2 days away (Wed Dec 9) | draft for P2 | P2 ≤ due < the payday after P2 | row for the current plan; gap T ≤ due < P2 |
| Plan fully checked off | exactly as the two rows above | same; checked bills read "Paid ✓" | |
| Payday passed, not planned, today nearer that payday (Sat Dec 12 to Mon Dec 14) | draft for L, "You were paid Fri, Dec 11" | L ≤ due < the payday after L, including days already past | "Planning Fri, Dec 18 instead?" |
| Payday passed, not planned, today nearer the next one (Tue Dec 15) | draft for P when at most 2 days away or nothing else is current; otherwise the current plan | P ≤ due < the payday after P | gap T ≤ due < P; "Got paid Fri, Dec 11 and didn't plan it? Plan that one" |
| No pay schedule | draft dated today | T ≤ due < T + 14 days | "Set up your pay schedule" card |

The gap list is shown only for the payday the app offers by itself (not for `?plan=`), so it can never span more than one pay period.

### 5.5 Bills and plans

- A new plan includes every bill due in its window that is in no plan (hidden inputs on the draft; the person's tap creates it).
- Creating or editing a bill adds its due dates only to plans that are not fully checked off (existing rule) **and whose window has not ended** (`windowEnd > today`). New.
- A bill edit changes a planned item's name or amount only when the item still shows the bill's previous name or amount, so a figure typed in a plan survives. New.
- Editing a plan's payday or next payday removes its not-checked bill items that now fall outside `[date, windowEnd)` and adds bills in no plan that the new window covers and the old one did not. The sheet says what moved. New.
- "Skip this time" removes the item; the amber "isn't in this plan" warning is what remains. Existing behaviour kept: a later edit to that bill puts it back.
- Checked-off items are never changed by any of this. A bill occurrence can be in only one plan.

### 5.6 Items and arithmetic

- A free-text item is stored as kind `spending` with no category and an optional `dueDate`. Savings and debt chips store `savings` / `debt` with the account. The "Savings" chip with no savings-type account creates an account named "Savings" with no balance in the same request.
- left = paycheck amount − all items. bills = items of kind `bill`. planned = the rest. All three are computed in the browser from what is typed (`src/lib/planner/plan-math.ts`), and the server value wins after each save.
- Old plans that used "Use $X as spending money" keep a "Spending money" item; it shows as an ordinary item.

### 5.7 Checking off and "today"

- Checking off still records what it records today (a transfer, an expense, or nothing for an item that stays in checking) and unchecking still reverses it. Only how it is reached changes: its own mode, only the box toggles, a message and Undo.
- `today()` follows the container's `TZ`, which `scripts/start.sh` sets from `APP_TIMEZONE` when `TZ` is unset.

## 6. Data model

No migration, no dropped column. `paycheck_line.due_date` (existing, nullable) is now also filled for non-bill items; the rule "a bill item is `kind = 'bill'`" is written next to the column, because a deleted bill leaves `bill_id` null and a gift now has a `due_date`.

## 7. Hidden or removed from view (routes and data stay)

Home: the Accounts and Net worth card, the "transactions need a category" banner (moves to `/transactions`), the paycheck list (now `/paychecks`), the status pills, the Pay / Allocated / Ticked off table, "Use $X as spending money", "Open plan". The New paycheck form. The Savings / Debt / Bill / Spending picker, Category and "Withdraw to cash account" while planning. Income category and Paid into when planning. "End" and "Delete" on bill rows; "Manage categories". Reports leaves the tab bar; Transactions, Import, Rules, Reports and Categories sit under Advanced.

## 8. Out of scope

Changing what a tick records; a simple "Update balance" field; quarterly or every-few-months bills; a per-user timezone; email or push reminders; reworking Reports; making "Skip this time" permanent; hiding bank-link chips for people without a bank connection; a List / Calendar switch.

## 9. Audit bugs this fixes

Home silent the day before payday; home stuck on the oldest unticked plan; home never looking ahead once a plan exists; planning a day late offering the wrong week; tapping a name recording a transaction; no date on a one-off item; the amount left off screen and not live; no warning when bills exceed the paycheck; a bill added later changing a plan silently; the false "keep the old amount" message; a hand-typed amount overwritten by an unrelated bill edit; bills back-filled into old plans; plan dates out of step with bill items; the wrong "next payday" in the home header; the server clock deciding "today"; "End" with no confirmation; setup never asking about subscriptions; forms that cannot be submitted before setup.

## 10. Tests

Unit tests sit next to the code (Vitest). The Playwright specs share one server and database and run in a fixed order (auth, backup, categories, import, onboarding, planner, pwa, then calendar), so every milestone runs the whole suite: `npm run check && npm run lint && npm test && PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test`. Never run `playwright install`. Role-name locators match substrings, so use `exact: true` for "Bills", "Paychecks", "Plan", "Add" and "Amount".