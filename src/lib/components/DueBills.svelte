<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { formatMoney } from '$lib/money';
	import { dayLabelFor } from '$lib/planner/describe';
	import type { BillOccurrence } from '$lib/server/repo/bills';
	import type { LineDetail } from '$lib/server/repo/paychecks';
	import type { BillAddedText } from '$lib/planner/describe';
	import BillAddedStatus from './BillAddedStatus.svelte';
	import Money from './Money.svelte';
	import PlanItemRow from './PlanItemRow.svelte';
	import QuickBillForm from './QuickBillForm.svelte';
	import { tick } from 'svelte';
	import { notSaved, refresh, revealAboveTabBar } from './save-in-place';
	import type { CategoryGroupOption, GapBill, RowDrafts } from './types';

	let {
		today,
		until,
		bills,
		hasAnyBills,
		amountMinor,
		setAsideMinor,
		plan = null,
		gap = [],
		currentPlan = null,
		collapseAfter = null,
		billForm = null,
		draftWindow = null
	}: {
		today: string;
		/** The next payday: bills due before it belong to this paycheck. */
		until: string;
		/** Every bill occurrence due in this paycheck's window. */
		bills: BillOccurrence[];
		/** Whether the person has any bill at all (else the "No bills ... yet" card). */
		hasAnyBills: boolean;
		/** The paycheck amount as typed, for the "more than this paycheck" line. */
		amountMinor: number | null;
		/** What the bills of this paycheck come to. */
		setAsideMinor: number;
		/**
		 * A saved plan: its bill items are rows here (name, day, amount field); a bill in no plan says
		 * so with "Add it". `rows` holds what is typed in the amount fields (owned by the sheet).
		 */
		plan?: { id: string; date: string; lines: LineDetail[]; rows: RowDrafts } | null;
		/** Due before this paycheck arrives and in no plan (read-only, links to the bill). */
		gap?: GapBill[];
		/** The plan covering today, linked from under the gap. */
		currentPlan?: { id: string; date: string } | null;
		/** Show this many rows, then "and 2 more, $X" (the draft, so its button stays in view). */
		collapseAfter?: number | null;
		/**
		 * "Add a bill or subscription" opens the bill form here (posting `?/addBill`); `added` is the
		 * page's result of the last one. Without it the control is a link to /bills.
		 */
		billForm?: {
			action: string;
			accounts: { id: string; name: string; type: string; archived?: boolean }[];
			groups: CategoryGroupOption[];
			defaultAccountId: string | null;
			added: BillAddedText | null;
			error: string | null;
		} | null;
		/** The draft's window, for the "before your next payday" sentence after adding a bill. */
		draftWindow?: { date: string; nextDate: string } | null;
	} = $props();

	const uid = $props.id();
	const day = (d: string) => dayLabelFor(d, today);
	const dueDay = (d: string) => (d === today ? 'today' : day(d));
	const key = (b: { billId: string; dueDate: string }) => `${b.billId}|${b.dueDate}`;

	let expanded = $state(false);
	const shown = $derived(
		collapseAfter !== null && !expanded && bills.length > collapseAfter + 1
			? bills.slice(0, collapseAfter)
			: bills
	);
	const hidden = $derived(bills.slice(shown.length));
	/** What the hidden rows add to this paycheck: bills already in another plan don't count. */
	const hiddenCounted = $derived(hidden.filter((b) => !b.plannedLineId));
	const hiddenTotal = $derived(hiddenCounted.reduce((t, b) => t + b.amountMinor, 0));
	const lineById = $derived(new Map((plan?.lines ?? []).map((l) => [l.id, l])));
	/** Bill items no occurrence points at (a deleted bill): still shown, they still count. */
	const orphans = $derived(
		(plan?.lines ?? []).filter(
			(l) => l.kind === 'bill' && !bills.some((b) => b.plannedLineId === l.id)
		)
	);
	type Entry = { key: string; dueDate: string; bill?: BillOccurrence; line?: LineDetail };
	const entries = $derived(
		[
			...shown.map((b): Entry => {
				const mine = !!plan && !!b.plannedLineId && b.plannedPaycheckId === plan.id;
				return {
					key: key(b),
					dueDate: b.dueDate,
					bill: b,
					line: mine ? lineById.get(b.plannedLineId!) : undefined
				};
			}),
			...orphans.map((l): Entry => ({ key: l.id, dueDate: l.dueDate ?? '', line: l }))
		].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
	);
	const shortBy = $derived(
		amountMinor !== null && setAsideMinor > amountMinor ? setAsideMinor - amountMinor : 0
	);
	const amber = $derived(entries.length > 0 || gap.length > 0 || shortBy > 0);

	/** The bill form, open in place (and kept open while the page reports a refused add). */
	let formOpen = $state(false);
	const showForm = $derived(formOpen || !!billForm?.error);
	let formBox = $state<HTMLElement>();

	async function toggleForm() {
		formOpen = !showForm;
		if (!formOpen) return;
		// On a phone, bring the whole form, down to "Add bill", clear of the tab bar.
		await tick();
		const submit = formBox?.querySelector('button:not([type="button"])');
		if (formBox && submit) revealAboveTabBar(formBox, submit);
	}

	/**
	 * The sentence after a bill is added, while it is still true: it goes once anything on the sheet
	 * is saved after it (a row's amount, an item, the paycheck amount), since a later save can change
	 * what it says ("That plan is now $50.00 over."). Each save brings new data from the server, so
	 * the data the sentence came with marks it.
	 */
	const stamp = $derived(plan?.lines ?? bills);
	const stampOf = new WeakMap<BillAddedText, unknown>();
	const added = $derived.by(() => {
		const a = billForm?.added;
		if (!a) return null;
		if (!stampOf.has(a)) stampOf.set(a, stamp);
		return stampOf.get(a) === stamp ? a : null;
	});

	/** "Add it" on its way, by bill occurrence: a second tap is ignored rather than refused. */
	let adding = $state<string[]>([]);
	let addError = $state<{ key: string; message: string } | null>(null);
	const addIt =
		(k: string): SubmitFunction =>
		({ cancel }) => {
			if (adding.includes(k)) return cancel();
			adding = [...adding, k];
			addError = null;
			return async ({ result }) => {
				const message = notSaved(result, 'Could not add it');
				if (message) addError = { key: k, message };
				else await refresh(result);
				adding = adding.filter((x) => x !== k);
			};
		};
</script>

<section
	class="rounded-card border p-4 sm:p-5 {amber
		? 'border-warning-tint bg-warning-tint text-warning-ink'
		: 'border-hairline bg-surface'}"
	aria-labelledby="due-{uid}"
>
	{#if !hasAnyBills && entries.length === 0 && gap.length === 0}
		<h2 id="due-{uid}" class="sr-only">Bills</h2>
		<p class="mb-3 text-sm text-muted">
			No bills or subscriptions yet. Add them once and you'll be warned here before every payday.
		</p>
	{:else}
		<h2 id="due-{uid}" class="text-sm font-extrabold">
			Due before your next payday ({day(until)})
		</h2>
		{#if entries.length}
			<ul class="mt-2 divide-y divide-warning/20 text-sm" aria-label="Bills due">
				{#each entries as e (e.key)}
					{@const b = e.bill}
					{#if plan && e.line}
						<PlanItemRow
							line={e.line}
							sub={day(e.dueDate)}
							amountText={plan.rows.text(e.line)}
							ondraft={(t) => plan.rows.set(e.line!.id, t)}
							serverError={plan.rows.error(e.line.id)}
							from={plan.date}
							{until}
							{today}
						/>
					{:else if b && plan && !b.plannedLineId}
						<li class="py-2.5">
							<div class="flex items-center gap-3">
								<p class="min-w-0 grow font-semibold">
									{b.name}, {formatMoney(b.amountMinor)}, is due {day(b.dueDate)} and isn't in this plan.
								</p>
								<form method="POST" action="?/addLine" class="shrink-0" use:enhance={addIt(e.key)}>
									<input type="hidden" name="paycheckId" value={plan.id} />
									<input type="hidden" name="kind" value="bill" />
									<input type="hidden" name="billId" value={b.billId} />
									<input type="hidden" name="dueDate" value={b.dueDate} />
									<button
										class="btn btn-sm"
										aria-label="Add {b.name} to plan"
										disabled={adding.includes(e.key)}>Add it</button
									>
								</form>
							</div>
							{#if addError?.key === e.key}
								<p class="error mt-2" role="alert">{addError.message}</p>
							{/if}
						</li>
					{:else if b}
						{@const elsewhere = !!b.plannedPaycheckId && b.plannedPaycheckId !== plan?.id}
						<li class="flex items-center gap-3 py-2.5">
							<div class="min-w-0 grow">
								<span class="block font-bold break-words text-ink">{b.name}</span>
								<span class="block text-[11px]">
									{day(b.dueDate)}{elsewhere ? ' · ' : ''}{#if elsewhere}<a
											class="font-bold underline"
											href="/paychecks/{b.plannedPaycheckId}"
											>In your {day(b.plannedPaycheckDate ?? b.dueDate)} plan</a
										>
									{/if}
								</span>
							</div>
							<span class="shrink-0 font-bold tabular-nums {elsewhere ? 'opacity-60' : 'text-ink'}">
								<Money
									cents={elsewhere ? (b.plannedAmountMinor ?? b.amountMinor) : b.amountMinor}
								/>
							</span>
						</li>
					{/if}
				{/each}
			</ul>
			{#if hidden.length}
				<button
					type="button"
					class="mt-1 text-xs font-bold underline"
					onclick={() => (expanded = true)}
				>
					and {hidden.length} more{hiddenCounted.length
						? `, ${formatMoney(hiddenTotal)}`
						: new Set(hidden.map((b) => b.plannedPaycheckId)).size === 1
							? ' in another plan'
							: ' in other plans'}
				</button>
			{/if}
			<p class="mt-2 border-t border-warning/20 pt-2 text-sm font-bold">
				Set aside for bills: {formatMoney(setAsideMinor)}
			</p>
		{:else}
			<p class="mt-1 text-sm text-muted">Nothing is due before {day(until)}.</p>
		{/if}

		{#if shortBy > 0}
			<p class="mt-2 text-sm font-bold text-danger" role="status">
				Bills due before {day(until)} come to {formatMoney(setAsideMinor)}. That is {formatMoney(
					shortBy
				)} more than this paycheck.
			</p>
		{/if}

		{#if gap.length}
			<p class="mt-2 text-sm" data-testid="due-before-payday">
				Also due before this paycheck arrives and not in any plan:
				{#each gap as g, i (key(g))}<a class="font-bold underline" href="/bills/{g.billId}"
						>{g.name}</a
					>&nbsp;· {dueDay(g.dueDate)} · {formatMoney(g.amountMinor)}{i < gap.length - 1
						? '; '
						: ''}{/each}{#if currentPlan}. <a
						class="font-bold underline"
						href="/paychecks/{currentPlan.id}">Open your {day(currentPlan.date)} plan</a
					>{/if}
			</p>
		{/if}
	{/if}

	{#if billForm}
		<button
			type="button"
			class="mt-3 inline-flex min-h-9 items-center text-sm font-bold {amber ? 'underline' : 'link'}"
			aria-expanded={showForm}
			onclick={toggleForm}>Add a bill or subscription</button
		>
		{#if showForm}
			<div
				class="mt-2 rounded-row border border-hairline bg-surface p-3 text-ink"
				bind:this={formBox}
			>
				<QuickBillForm
					accounts={billForm.accounts}
					groups={billForm.groups}
					defaultAccountId={billForm.defaultAccountId}
					action={billForm.action}
					{today}
					error={billForm.error}
					suggest={!hasAnyBills}
					nested
					autofocus
					onsaved={() => (formOpen = false)}
				/>
			</div>
		{:else if added}
			<BillAddedStatus
				class="mt-1 {amber ? '' : 'text-good'}"
				{added}
				{today}
				draft={draftWindow}
				planOnScreen={plan?.id ?? null}
			/>
		{/if}
	{:else}
		<a
			class="mt-3 inline-flex min-h-9 items-center text-sm font-bold {amber ? 'underline' : 'link'}"
			href="/bills">Add a bill or subscription</a
		>
	{/if}
</section>
