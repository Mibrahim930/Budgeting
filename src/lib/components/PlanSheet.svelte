<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { centsToInput, parseMoney } from '$lib/money';
	import { addDays, isDate } from '$lib/month';
	import { dayLabelFor, describeSaved, paydayHeadline, planHeadline } from '$lib/planner/describe';
	import type { Snippet } from 'svelte';
	import DueBills from './DueBills.svelte';
	import SummaryBar from './SummaryBar.svelte';
	import type { HomeLead } from './types';

	type MovedBill = { label: string; dueDate: string };
	type Moved = { removed: MovedBill[]; added: MovedBill[] };

	let {
		lead,
		today,
		hasAnyBills,
		hasSchedule = true,
		back = null,
		form = null,
		children,
		aside
	}: {
		lead: HomeLead;
		today: string;
		hasAnyBills: boolean;
		hasSchedule?: boolean;
		/** A link above the sheet ("‹ Back", "← All paychecks"). */
		back?: { href: string; label: string } | null;
		/** The page's action result. */
		form?: { error?: string; saved?: boolean; moved?: Moved } | null;
		/** Saved plan: what goes under the bills card (the checklist and the add-to-plan form). */
		children?: Snippet;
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
	const billsMinor = $derived(
		plan
			? plan.lines.filter((l) => l.kind === 'bill').reduce((t, l) => t + l.amountMinor, 0)
			: counted.reduce((t, b) => t + b.amountMinor, 0)
	);
	const plannedMinor = $derived(plan ? plan.totals.allocated - billsMinor : null);
	const anyDone = $derived(!!plan && (plan.incomeConfirmed || plan.totals.doneCount > 0));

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
</script>

<section
	data-testid="plan"
	data-paycheck-id={plan?.id ?? ''}
	class="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-start"
	aria-labelledby="sheet-title-{uid}"
>
	<div class="min-w-0 space-y-4">
		<div>
			{#if back}<a href={back.href} class="link text-sm">{back.label}</a>{/if}
			<p class="eyebrow mt-1">{headline}</p>
			<h1 id="sheet-title-{uid}" class="display">{day(date)} paycheck</h1>
			{#if plan?.note}<p class="mt-0.5 text-sm text-muted">{plan.note}</p>{/if}
		</div>

		<SummaryBar
			bind:amountText
			savedAmountMinor={savedAmount}
			{billsMinor}
			{plannedMinor}
			received={!!plan?.incomeConfirmed}
			formId={draft ? `start-plan-${uid}` : null}
			paycheckId={plan?.id ?? null}
			onsaved={() => (amountText = asText(savedAmount))}
		/>

		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}

		{#if plan && lead.kind === 'plan'}
			<DueBills
				{today}
				until={plan.windowEnd}
				bills={plan.billsDue}
				{hasAnyBills}
				{amountMinor}
				setAsideMinor={billsMinor}
				plan={{ id: plan.id, lines: plan.lines }}
				gap={lead.dueBeforePayday}
			/>
			{@render children?.()}
		{:else if draft && lead.kind === 'draft'}
			<DueBills
				{today}
				until={draft.nextDate}
				bills={draft.billsDue}
				{hasAnyBills}
				amountMinor={parseMoney(amountText) === null && savedAmount === null ? null : amountMinor}
				setAsideMinor={billsMinor}
				gap={lead.offered ? draft.dueBeforePayday : []}
				currentPlan={lead.currentPlan}
				collapseAfter={3}
			/>

			<form
				id="start-plan-{uid}"
				method="POST"
				action={startAction}
				use:enhance={() => {
					submitting = true;
					return async ({ update }) => {
						await update({ reset: false });
						submitting = false;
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
						if (result.type === 'failure') {
							editError = String(result.data?.error ?? 'Could not save');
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
					if (!confirm('Delete this plan? Its items go with it.')) cancel();
				}}
			>
				<input type="hidden" name="paycheckId" value={plan.id} />
				<button class="btn-danger" disabled={anyDone}>Delete this plan</button>
				{#if anyDone}<p class="mt-2 text-xs text-muted">Uncheck everything first.</p>{/if}
			</form>
		</details>
	{/if}
</section>
