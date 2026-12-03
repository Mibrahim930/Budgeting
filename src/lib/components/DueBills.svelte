<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatMoney } from '$lib/money';
	import { dayLabelFor } from '$lib/planner/describe';
	import type { BillOccurrence } from '$lib/server/repo/bills';
	import Money from './Money.svelte';
	import type { GapBill } from './types';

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
		collapseAfter = null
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
		/** A saved plan: rows say whether each bill is in it, with "Add it" for the missing ones. */
		plan?: { id: string; lines: { id: string; amountMinor: number; status: string }[] } | null;
		/** Due before this paycheck arrives and in no plan (read-only, links to the bill). */
		gap?: GapBill[];
		/** The plan covering today, linked from under the gap. */
		currentPlan?: { id: string; date: string } | null;
		/** Show this many rows, then "and 2 more, $X" (the draft, so its button stays in view). */
		collapseAfter?: number | null;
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
	const shortBy = $derived(
		amountMinor !== null && setAsideMinor > amountMinor ? setAsideMinor - amountMinor : 0
	);
	const amber = $derived(bills.length > 0 || gap.length > 0 || shortBy > 0);
</script>

<section
	class="rounded-card border p-4 sm:p-5 {amber
		? 'border-warning-tint bg-warning-tint text-warning-ink'
		: 'border-hairline bg-surface'}"
	aria-labelledby="due-{uid}"
>
	{#if !hasAnyBills && bills.length === 0 && gap.length === 0}
		<h2 id="due-{uid}" class="sr-only">Bills</h2>
		<p class="mb-3 text-sm text-muted">
			No bills or subscriptions yet. Add them once and you'll be warned here before every payday.
		</p>
	{:else}
		<h2 id="due-{uid}" class="text-sm font-extrabold">
			Due before your next payday ({day(until)})
		</h2>
		{#if bills.length}
			<ul class="mt-2 divide-y divide-warning/20 text-sm" aria-label="Bills due">
				{#each shown as b (key(b))}
					{@const mine = !!plan && b.plannedPaycheckId === plan.id}
					{@const line = mine && b.plannedLineId ? lineById.get(b.plannedLineId) : undefined}
					<li class="flex items-center gap-3 py-2.5">
						{#if plan && !b.plannedLineId}
							<p class="min-w-0 grow font-semibold">
								{b.name}, {formatMoney(b.amountMinor)}, is due {day(b.dueDate)} and isn't in this plan.
							</p>
							<form
								method="POST"
								action="?/addLine"
								class="shrink-0"
								use:enhance={() =>
									async ({ update }) =>
										update({ reset: false })}
							>
								<input type="hidden" name="paycheckId" value={plan.id} />
								<input type="hidden" name="kind" value="bill" />
								<input type="hidden" name="billId" value={b.billId} />
								<input type="hidden" name="dueDate" value={b.dueDate} />
								<button class="btn btn-sm" aria-label="Add {b.name} to plan">Add it</button>
							</form>
						{:else}
							<div class="min-w-0 grow">
								<span class="block truncate font-bold text-ink">{b.name}</span>
								<span class="block text-[11px]">
									{day(b.dueDate)}{b.plannedPaycheckId && !mine
										? ' · '
										: ''}{#if b.plannedPaycheckId && !mine}<a
											class="font-bold underline"
											href="/paychecks/{b.plannedPaycheckId}"
											>In your {day(b.plannedPaycheckDate ?? b.dueDate)} plan</a
										>
									{/if}
								</span>
							</div>
							{#if mine}
								<span class="shrink-0 text-xs font-bold text-good">
									{line?.status === 'done' ? 'Paid ✓' : 'In this plan ✓'}
								</span>
							{/if}
							<span
								class="shrink-0 font-bold tabular-nums {b.plannedPaycheckId && !mine
									? 'opacity-60'
									: 'text-ink'}"
							>
								<Money cents={line?.amountMinor ?? b.amountMinor} />
							</span>
						{/if}
					</li>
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

	<a
		class="mt-3 inline-flex min-h-9 items-center text-sm font-bold {amber ? 'underline' : 'link'}"
		href="/bills">Add a bill or subscription</a
	>
</section>
