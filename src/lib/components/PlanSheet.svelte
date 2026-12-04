<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { centsToInput, formatMoney, parseItemAmount, parseMoney } from '$lib/money';
	import { addDays, isDate } from '$lib/month';
	import {
		dayLabelFor,
		describeSaved,
		paydayHeadline,
		planHeadline,
		type BillAddedText
	} from '$lib/planner/describe';
	import { planSplit } from '$lib/planner/plan-math';
	import type { LineDetail } from '$lib/server/repo/paychecks';
	import { tick, untrack, type Snippet } from 'svelte';
	import AddRow from './AddRow.svelte';
	import CheckOffList from './CheckOffList.svelte';
	import DueBills from './DueBills.svelte';
	import PlanItemRow from './PlanItemRow.svelte';
	import { notSaved, refresh, revealAboveTabBar } from './save-in-place';
	import SummaryBar from './SummaryBar.svelte';
	import type { CategoryGroupOption, HomeLead, RowDrafts } from './types';

	type MovedBill = { label: string; dueDate: string };
	type Moved = { removed: MovedBill[]; added: MovedBill[] };

	let {
		lead,
		today,
		hasAnyBills,
		hasSchedule = true,
		accounts = [],
		groups = [],
		defaultAccountId = null,
		back = null,
		form = null,
		aside
	}: {
		lead: HomeLead;
		today: string;
		hasAnyBills: boolean;
		hasSchedule?: boolean;
		/** The person's accounts, for the "Add to plan" chips and the bill form. */
		accounts?: { id: string; name: string; type: string; archived?: boolean }[];
		/** Spending categories, for the bill form's "More options". */
		groups?: CategoryGroupOption[];
		/** The account a new bill is paid from unless another is picked. */
		defaultAccountId?: string | null;
		/** A link above the sheet ("‹ Back", "← All paychecks"). */
		back?: { href: string; label: string } | null;
		/** The page's action result. */
		form?: {
			error?: string;
			saved?: boolean;
			moved?: Moved;
			lineId?: string;
			/** The refusal came from the bill form. */
			bill?: boolean;
			billAdded?: BillAddedText;
		} | null;
		/** The right-hand column on desktop, after the sheet on a phone (other paychecks, etc.). */
		aside?: Snippet;
	} = $props();

	const uid = $props.id();
	const day = (d: string) => dayLabelFor(d, today);

	const plan = $derived(lead.kind === 'plan' ? lead.paycheck : null);
	const draft = $derived(lead.kind === 'draft' ? lead.draft : null);
	const date = $derived(plan?.date ?? draft!.date);
	const nextDate = $derived(plan ? plan.windowEnd : draft!.nextDate);
	const savedAmount = $derived(plan ? plan.amountMinor : (draft?.amountMinor ?? null));

	// The amount as typed. The server's value wins whenever it changes (after every save).
	const asText = (cents: number | null) => (cents === null ? '' : centsToInput(cents));
	let amountText = $derived(asText(savedAmount));
	const amountMinor = $derived(Math.abs(parseMoney(amountText) ?? savedAmount ?? 0));

	/** Draft: the bills it will plan (those in no other plan). */
	const counted = $derived(draft ? draft.billsDue.filter((b) => !b.plannedLineId) : []);
	const anyDone = $derived(!!plan && (plan.incomeConfirmed || plan.totals.doneCount > 0));

	// What is typed in each item's amount field, by line id. A row drops its own draft once its
	// save is back, so new data from a save elsewhere never overwrites what is being typed here.
	let rowTexts = $state<Record<string, string>>({});
	// Drafts of items that are gone (removed, skipped, another plan) are dropped.
	$effect.pre(() => {
		const ids = new Set((plan?.lines ?? []).map((l) => l.id));
		const drafts = untrack(() => rowTexts);
		if (Object.keys(drafts).some((id) => !ids.has(id))) {
			rowTexts = Object.fromEntries(Object.entries(drafts).filter(([id]) => ids.has(id)));
		}
	});
	const rows: RowDrafts = {
		text: (l) => rowTexts[l.id] ?? centsToInput(l.amountMinor),
		set: (id, text) => {
			const next = { ...rowTexts };
			if (text === null) delete next[id];
			else next[id] = text;
			rowTexts = next;
		},
		error: (id) => (form?.lineId === id ? (form.error ?? null) : null)
	};
	// Plan mode, or Check off mode (spec 4.3): always starts on Plan, never switches by itself.
	let mode = $state<'plan' | 'check'>('plan');
	/**
	 * "How much?" in "Add to plan": counted as soon as it is typed (spec 4.2 item 6), in Plan mode
	 * only (the add row is not there in Check off mode).
	 */
	let addText = $state('');
	/** An unparseable field (a minus sign included) counts as its last saved value. */
	const typed = (text: string | undefined, saved: number) => parseItemAmount(text ?? '') ?? saved;

	/** Bills, everything else planned, and what is left, all from what is typed (spec 5.6). */
	const split = $derived(
		planSplit(
			{ amountMinor },
			plan
				? [
						...plan.lines.map((l) => ({
							kind: l.kind,
							amountMinor:
								l.status === 'done' ? l.amountMinor : typed(rowTexts[l.id], l.amountMinor)
						})),
						{ kind: 'spending' as const, amountMinor: mode === 'plan' ? typed(addText, 0) : 0 }
					]
				: counted.map((b) => ({ kind: 'bill' as const, amountMinor: b.amountMinor }))
		)
	);

	/** "Your plan": every item but bills, dated ones first by day, then in the order added. */
	const items = $derived(
		(plan?.lines ?? [])
			.filter((l) => l.kind !== 'bill')
			.map((l, i) => ({ l, i }))
			.sort(
				(a, b) =>
					Number(!a.l.dueDate) - Number(!b.l.dueDate) ||
					(a.l.dueDate ?? '').localeCompare(b.l.dueDate ?? '') ||
					a.i - b.i
			)
			.map((x) => x.l)
	);
	const billLines = $derived(
		(plan?.lines ?? [])
			.filter((l) => l.kind === 'bill')
			.sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
	);
	/** The line under an item's name (spec 4.2 item 5). */
	function subOf(l: LineDetail): string {
		switch (l.kind) {
			case 'bill':
				return l.dueDate ? day(l.dueDate) : '';
			case 'savings':
				return `to ${l.toAccountName ?? 'a removed account'}`;
			case 'debt':
				return `${l.toAccountName ?? 'Debt'} payment`;
			case 'spending':
				if (l.toAccountId) return `to ${l.toAccountName ?? 'cash'}`;
				return l.dueDate ? `by ${day(l.dueDate)}` : '';
		}
	}

	const doneCount = $derived(plan ? plan.totals.doneCount + (plan.incomeConfirmed ? 1 : 0) : 0);
	const totalCount = $derived(plan ? plan.lines.length + 1 : 0);
	/**
	 * The item just removed, kept with the plan data it was removed on: Undo puts it back, and the
	 * next save anywhere on the sheet brings new data and the offer goes.
	 */
	let removed = $state.raw<{ line: LineDetail; on: unknown } | null>(null);
	const shownRemoved = $derived(removed && removed.on === plan ? removed.line : null);
	let undoError = $state('');
	/** An Undo on its way: a second tap must not add the item twice. */
	let undoing = $state(false);
	const undoRemove: SubmitFunction = ({ cancel }) => {
		if (undoing) return cancel();
		undoing = true;
		undoError = '';
		return async ({ result }) => {
			undoing = false;
			const refused = notSaved(result, 'Could not put it back');
			if (refused) {
				undoError = refused;
				return;
			}
			removed = null;
			await refresh(result);
		};
	};

	/** "Plan this paycheck" refused (an amount that can't be read): shown in the pinned bar. */
	let startError = $state('');

	const headline = $derived(
		plan
			? planHeadline(today, plan.date, plan.windowEnd)
			: paydayHeadline(today, date, { hasSchedule })
	);

	let submitting = $state(false);
	const startAction = $derived(
		`?/startPlan&${new URLSearchParams({ plan: date, next: nextDate })}`
	);

	/** The other payday worth a tap (spec 4.1 item 7): only on the payday the app offers itself. */
	const alternative = $derived(
		lead.kind === 'draft' && lead.offered ? lead.draft.alternative : null
	);
	const altHref = $derived(
		alternative
			? `/?${new URLSearchParams({ plan: alternative.date, next: alternative.nextDate })}`
			: ''
	);

	// "Edit dates or note": open on its own state (a save never collapses it), with its own result.
	// A save that moved the plan off home lands on its page with the message (page.state).
	const carried = page.state.planSaved ?? '';
	let editOpen = $state(!!carried);
	let savedMessage = $state(carried);
	let editError = $state('');
	/** The payday as typed, so "Next payday" can't be set on or before it. */
	let editDate = $derived(plan?.date ?? '');

	/** "Add a bill or subscription" in the bills card, on a draft and on a plan. */
	const billForm = $derived({
		// A `/?plan=` draft keeps its payday when the page reloads without JavaScript.
		action:
			lead.kind === 'draft' && !lead.offered
				? `?/addBill&${new URLSearchParams({ plan: date, next: nextDate })}`
				: '?/addBill',
		accounts,
		groups,
		defaultAccountId,
		added: form?.billAdded ?? null,
		error: form?.bill ? (form.error ?? null) : null
	});
</script>

<!-- The pinned bar is a direct child of the element spanning the whole sheet, so it stays pinned
     to the end of the page (amendment A17). -->
<section
	data-testid="plan"
	data-paycheck-id={plan?.id ?? ''}
	class="space-y-4"
	aria-labelledby="sheet-title-{uid}"
>
	<div>
		{#if back}<a href={back.href} class="link text-sm">{back.label}</a>{/if}
		<p class="eyebrow mt-1">{headline}</p>
		<h1 id="sheet-title-{uid}" class="display">{day(date)} paycheck</h1>
		{#if plan?.note}<p class="mt-0.5 text-sm text-muted">{plan.note}</p>{/if}
	</div>

	<SummaryBar
		bind:amountText
		{split}
		showPlanned={!!plan}
		received={!!plan?.incomeConfirmed}
		formId={draft ? `start-plan-${uid}` : null}
		paycheckId={plan?.id ?? null}
		savedText={asText(savedAmount)}
		error={startError}
		stamp={plan}
		oninput={() => (startError = '')}
		onsaved={(sent, ok) => {
			// The server's value back, unless more was typed since that save was sent.
			if (!ok || amountText === sent) amountText = asText(savedAmount);
		}}
	/>

	<div class="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-start">
		<div class="min-w-0 space-y-4">
			{#if plan}
				<div
					class="grid grid-cols-2 gap-1 rounded-[14px] border border-hairline bg-surface p-1"
					role="group"
					aria-label="Plan or check off"
				>
					<button
						type="button"
						class="min-h-10 rounded-[11px] text-sm font-extrabold {mode === 'plan'
							? 'bg-accent text-white'
							: 'text-muted hover:text-ink'}"
						aria-pressed={mode === 'plan'}
						onclick={() => (mode = 'plan')}>Plan</button
					>
					<button
						type="button"
						class="min-h-10 rounded-[11px] text-sm font-extrabold {mode === 'check'
							? 'bg-accent text-white'
							: 'text-muted hover:text-ink'}"
						aria-pressed={mode === 'check'}
						onclick={() => {
							mode = 'check';
							// What was typed but not added is not part of the plan.
							addText = '';
						}}>Check off {doneCount}/{totalCount}</button
					>
				</div>
			{/if}

			{#if form?.error && !form.lineId && !form.bill}
				<p class="error" role="alert">{form.error}</p>
			{/if}

			{#if plan && lead.kind === 'plan'}
				{#if mode === 'check'}
					<CheckOffList paycheck={plan} lines={[...billLines, ...items]} {subOf} {today} />
				{:else}
					<DueBills
						{today}
						until={plan.windowEnd}
						bills={plan.billsDue}
						{hasAnyBills}
						{amountMinor}
						setAsideMinor={split.bills}
						plan={{ id: plan.id, date: plan.date, lines: plan.lines, rows }}
						gap={lead.dueBeforePayday}
						{billForm}
					/>

					{#if shownRemoved}
						{@const r = shownRemoved}
						<div
							class="flex items-center gap-3 rounded-control bg-tonal px-3 py-2 text-sm text-ink"
							role="status"
						>
							<p class="min-w-0 grow font-semibold">
								Removed {r.label ?? 'an item'}, {formatMoney(r.amountMinor)}.
							</p>
							<form method="POST" action="?/addLine" use:enhance={undoRemove} class="shrink-0">
								<input type="hidden" name="paycheckId" value={plan.id} />
								<input type="hidden" name="kind" value={r.kind} />
								<input type="hidden" name="label" value={r.label ?? ''} />
								<input type="hidden" name="amount" value={centsToInput(r.amountMinor)} />
								<input type="hidden" name="dueDate" value={r.dueDate ?? ''} />
								<input type="hidden" name="toAccountId" value={r.toAccountId ?? ''} />
								<input type="hidden" name="fromAccountId" value={r.fromAccountId ?? ''} />
								<input type="hidden" name="categoryId" value={r.categoryId ?? ''} />
								<button
									class="text-sm font-extrabold text-accent underline disabled:opacity-60"
									disabled={undoing}>Undo</button
								>
							</form>
						</div>
						{#if undoError}<p class="error" role="alert">{undoError}</p>{/if}
					{/if}

					<section class="card" aria-labelledby="your-plan-{uid}">
						<div class="flex items-baseline justify-between gap-3">
							<h2 id="your-plan-{uid}" class="text-sm font-extrabold">Your plan</h2>
							{#if !items.length}<p class="text-sm text-muted">Nothing added yet.</p>{/if}
						</div>
						{#if items.length}
							<ul class="mt-1 divide-y divide-hairline">
								{#each items as l (l.id)}
									<PlanItemRow
										line={l}
										sub={subOf(l)}
										amountText={rows.text(l)}
										ondraft={(t) => rows.set(l.id, t)}
										serverError={rows.error(l.id)}
										onremoved={(gone) => {
											undoError = '';
											removed = { line: gone, on: plan };
										}}
										from={plan.date}
										until={plan.windowEnd}
										{today}
									/>
								{/each}
							</ul>
						{/if}
						<div class="mt-3 border-t border-hairline pt-3">
							<AddRow
								paycheckId={plan.id}
								depositAccountId={plan.accountId}
								{accounts}
								openBills={plan.billsDue.filter((b) => !b.plannedLineId)}
								from={plan.date}
								until={plan.windowEnd}
								{today}
								left={split.left}
								bind:amountText={addText}
							/>
						</div>
					</section>

					<div
						class="rounded-row px-4 py-3 {split.left < 0
							? 'bg-danger-tint text-danger'
							: 'bg-tonal text-ink'}"
						data-testid="leftover"
					>
						{#if split.left < 0}
							<p class="text-sm font-extrabold">Over by {formatMoney(-split.left)}</p>
							<p class="mt-0.5 text-xs">
								You've planned {formatMoney(-split.left)} more than this paycheck. Lower an amount above.
							</p>
						{:else}
							<p class="flex items-baseline justify-between gap-3 text-sm font-extrabold">
								<span>Left to spend</span>
								<span class="tabular-nums">{formatMoney(split.left)}</span>
							</p>
							<p class="mt-0.5 text-xs text-muted">Stays in {plan.accountName}. Nothing to do.</p>
						{/if}
					</div>
				{/if}
			{:else if draft && lead.kind === 'draft'}
				<DueBills
					{today}
					until={draft.nextDate}
					bills={draft.billsDue}
					{hasAnyBills}
					amountMinor={parseMoney(amountText) === null && savedAmount === null ? null : amountMinor}
					setAsideMinor={split.bills}
					gap={lead.offered ? draft.dueBeforePayday : []}
					currentPlan={lead.currentPlan}
					collapseAfter={3}
					{billForm}
					draftWindow={{ date: draft.date, nextDate: draft.nextDate }}
				/>

				<form
					id="start-plan-{uid}"
					method="POST"
					action={startAction}
					use:enhance={() => {
						submitting = true;
						startError = '';
						return async ({ result, update }) => {
							const refused = notSaved(result);
							if (refused || result.type !== 'redirect') {
								submitting = false;
								if (refused) startError = refused;
								else await update({ reset: false });
								return;
							}
							await goto(result.location, { invalidateAll: true });
							// Adding to the plan comes next: bring "Add to plan" clear of the tab bar (A9).
							await tick();
							const add = document.querySelector('[data-testid="add-row"]');
							const button = add?.querySelector('[data-testid="add-button"]');
							if (add && button) revealAboveTabBar(add, button);
						};
					}}
				>
					<input type="hidden" name="date" value={draft.date} />
					<input type="hidden" name="nextDate" value={draft.nextDate} />
					{#each counted as b (`${b.billId}|${b.dueDate}`)}
						<input type="hidden" name="bills" value="{b.billId}|{b.dueDate}" />
					{/each}
					<button class="btn w-full" disabled={submitting}>Plan this paycheck</button>
					<p class="mt-1.5 text-center text-xs text-muted">Nothing is saved until you tap this.</p>
				</form>

				{#if alternative}
					<p class="text-center text-sm">
						{#if draft.late}
							<a class="link" href={altHref}>Planning {day(alternative.date)} instead?</a>
						{:else}
							Got paid {day(alternative.date)} and didn't plan it?
							<a class="link" href={altHref}>Plan that one</a>
						{/if}
					</p>
				{/if}

				<details class="card">
					<summary class="cursor-pointer text-sm font-bold">Different dates?</summary>
					<form method="GET" action="/" class="mt-3 grid grid-cols-2 gap-3">
						<div>
							<label class="label" for="ask-plan-{uid}">Payday</label>
							<input
								class="input"
								id="ask-plan-{uid}"
								type="date"
								name="plan"
								value={draft.date}
								required
							/>
						</div>
						<div>
							<label class="label" for="ask-next-{uid}">Next payday</label>
							<input
								class="input"
								id="ask-next-{uid}"
								type="date"
								name="next"
								value={draft.nextDate}
							/>
						</div>
						<button class="btn-secondary col-span-2">Show</button>
					</form>
				</details>
			{/if}
		</div>

		{#if aside}
			<div class="min-w-0 space-y-4">{@render aside()}</div>
		{/if}

		{#if plan}
			<details class="card min-w-0 md:col-start-1" bind:open={editOpen}>
				<summary class="cursor-pointer text-sm font-bold">Edit dates or note</summary>
				<form
					method="POST"
					action="?/updatePaycheck"
					class="mt-3 grid grid-cols-2 gap-3"
					use:enhance={({ formData }) => {
						savedMessage = '';
						editError = '';
						editOpen = true;
						const newDate = String(formData.get('date') ?? '') || date;
						return async ({ result, update }) => {
							const refused = notSaved(result);
							if (refused) {
								editError = refused;
								return;
							}
							if (result.type !== 'success' || !result.data?.moved) return update({ reset: false });
							const message = describeSaved(result.data.moved as Moved, newDate);
							const href = typeof result.data.href === 'string' ? result.data.href : null;
							if (href && page.url.pathname === '/' && href !== '/') {
								// The plan no longer leads home: follow it, or home would swap in a draft.
								await goto(href, { state: { planSaved: message } });
								return;
							}
							await update({ reset: false });
							savedMessage = message;
						};
					}}
				>
					<input type="hidden" name="paycheckId" value={plan.id} />
					<div>
						<label class="label" for="edit-date-{uid}">Payday</label>
						<input
							class="input read-only:bg-ground read-only:text-muted"
							id="edit-date-{uid}"
							type="date"
							name="date"
							bind:value={editDate}
							readonly={plan.incomeConfirmed}
							aria-describedby={plan.incomeConfirmed ? `edit-date-hint-${uid}` : undefined}
							required
						/>
					</div>
					<div>
						<label class="label" for="edit-next-{uid}">Next payday</label>
						<input
							class="input"
							id="edit-next-{uid}"
							type="date"
							name="nextDate"
							value={plan.windowEnd}
							min={isDate(editDate) ? addDays(editDate, 1) : undefined}
							required
						/>
					</div>
					{#if plan.incomeConfirmed}
						<p id="edit-date-hint-{uid}" class="col-span-2 -mt-1 text-xs text-muted">
							Uncheck “Paycheck received” to change the payday.
						</p>
					{/if}
					<div class="col-span-2">
						<label class="label" for="edit-note-{uid}">Note</label>
						<input class="input" id="edit-note-{uid}" name="note" value={plan.note ?? ''} />
					</div>
					<div class="col-span-2 flex items-center justify-end gap-3">
						{#if editError}
							<p class="error grow" role="alert">{editError}</p>
						{:else if savedMessage}
							<p class="grow text-sm font-semibold text-good" role="status">{savedMessage}</p>
						{/if}
						<button class="btn">Save</button>
					</div>
				</form>
				<form
					method="POST"
					action="?/deletePaycheck"
					class="mt-4 border-t border-hairline pt-4"
					use:enhance={({ cancel }) => {
						// Asked inside enhance: its fetch ignores a submit event's preventDefault.
						if (!confirm('Delete this plan? Its items go with it.')) return cancel();
						editError = '';
						return async ({ result, update }) => {
							const refused = notSaved(result, 'Could not delete');
							if (refused) editError = refused;
							else await update();
						};
					}}
				>
					<input type="hidden" name="paycheckId" value={plan.id} />
					<button class="btn-danger" disabled={anyDone}>Delete this plan</button>
					{#if anyDone}<p class="mt-2 text-xs text-muted">Uncheck everything first.</p>{/if}
				</form>
			</details>
		{/if}
	</div>
</section>
