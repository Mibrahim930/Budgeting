<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { tick } from 'svelte';
	import { formatMoney, parseItemAmount } from '$lib/money';
	import type { BillOccurrence } from '$lib/server/repo/bills';
	import DayChips from './DayChips.svelte';
	import { notSaved, refresh, revealAboveTabBar } from './save-in-place';

	// "Add to plan" (spec 4.2 item 6): one row for anything. Chips pick a savings account, a card or
	// loan, or a bill due in no plan; otherwise it is a free-text item with an optional day. No
	// category or account question. Posts the existing `?/addLine`.
	let {
		paycheckId,
		depositAccountId,
		accounts,
		openBills,
		from,
		until,
		today,
		left,
		amountText = $bindable('')
	}: {
		paycheckId: string;
		/** The account the paycheck is paid into (never a chip: money can't move to itself). */
		depositAccountId: string;
		accounts: { id: string; name: string; type: string; archived?: boolean }[];
		/** Bills due in this paycheck's window that are in no plan. */
		openBills: BillOccurrence[];
		/** The payday and next payday, for the "When?" chips. */
		from: string;
		until: string;
		today: string;
		/** What is left to spend once what is typed here is added (the sheet's live figure). */
		left: number;
		/** "How much?", owned by the sheet so the pinned figure moves while typing. */
		amountText?: string;
	} = $props();

	type Chip =
		| { kind: 'savings' | 'debt'; accountId: string; name: string }
		| { kind: 'new-savings'; name: string }
		| { kind: 'other' };

	const savingsChip = (a: { id: string; name: string }): Chip => ({
		kind: 'savings',
		accountId: a.id,
		name: a.name
	});
	const debtChip = (a: { id: string; name: string }): Chip => ({
		kind: 'debt',
		accountId: a.id,
		name: a.name
	});
	const newSavings: Chip = { kind: 'new-savings', name: 'Savings' };
	const another: Chip = { kind: 'other' };

	const uid = $props.id();
	const isDebt = (t: string) => t === 'credit' || t === 'loan';
	const usable = $derived(accounts.filter((a) => !a.archived && a.id !== depositAccountId));
	const savingsAccounts = $derived(usable.filter((a) => a.type === 'savings'));
	const debtAccounts = $derived(usable.filter((a) => isDebt(a.type)));
	/** Other non-debt accounts (a second checking, cash) sit behind "Another account" (A12). */
	const otherAccounts = $derived(usable.filter((a) => a.type !== 'savings' && !isDebt(a.type)));

	let chip = $state<Chip | null>(null);
	let name = $state('');
	let dueDate = $state('');
	let otherId = $state('');
	let error = $state('');
	let busy = $state(false);
	let nameInput = $state<HTMLInputElement>();
	let amountInput = $state<HTMLInputElement>();
	let formEl = $state<HTMLFormElement>();
	let addButton = $state<HTMLButtonElement>();
	/** Bill chips on their way (`billId|dueDate`): a second tap is ignored, not refused. */
	let addingBills = $state<string[]>([]);

	/** "How much?": a minus sign makes it unreadable (A19). */
	const amount = $derived(parseItemAmount(amountText));
	const freeText = $derived(chip === null);
	// "Add" waits for an amount above zero, so a $0.00 item can't be added by accident.
	const ready = $derived(
		amount !== null &&
			amount > 0 &&
			(chip === null ? !!name.trim() : chip.kind !== 'other' || !!otherId) &&
			!busy
	);
	const chipOn = (c: Chip) =>
		!!chip &&
		chip.kind === c.kind &&
		('accountId' in chip && 'accountId' in c ? chip.accountId === c.accountId : true);

	async function choose(c: Chip) {
		error = '';
		if (chipOn(c)) {
			chip = null;
			name = '';
			return;
		}
		chip = c;
		name = 'name' in c ? c.name : '';
		dueDate = '';
		await tick();
		if (c.kind === 'other') return;
		amountInput?.focus();
	}

	function clear() {
		chip = null;
		name = '';
		amountText = '';
		dueDate = '';
		otherId = '';
	}

	/**
	 * While a field of the row is in use, keep its "Add" button clear of the phone tab bar (the
	 * "When?" chips and the hint can push it down), with the fields still under the pinned bar.
	 */
	function reveal() {
		requestAnimationFrame(() => {
			if (formEl && addButton) revealAboveTabBar(formEl, addButton);
		});
	}

	const add: SubmitFunction = ({ cancel }) => {
		if (busy) return cancel();
		busy = true;
		error = '';
		return async ({ result }) => {
			const message = notSaved(result, 'Could not add it');
			if (message) {
				busy = false;
				error = message;
				return;
			}
			// Not enhance's update(): its focus reset would fight the focus set below.
			await refresh(result);
			busy = false;
			if (result.type === 'success') {
				clear();
				await tick();
				nameInput?.focus();
			}
		};
	};
	const addBill =
		(key: string): SubmitFunction =>
		({ cancel }) => {
			if (addingBills.includes(key)) return cancel();
			addingBills = [...addingBills, key];
			error = '';
			return async ({ result }) => {
				const message = notSaved(result, 'Could not add it');
				if (message) error = message;
				else await refresh(result);
				addingBills = addingBills.filter((k) => k !== key);
			};
		};

	const chipClass =
		'inline-flex min-h-9 shrink-0 items-center rounded-full border px-3 text-xs font-bold whitespace-nowrap';
	const on = 'border-accent bg-accent text-white';
	const off = 'border-hairline bg-surface text-ink hover:border-accent';
</script>

<section aria-labelledby="add-{uid}" data-testid="add-row">
	<h2 id="add-{uid}" class="text-sm font-extrabold">Add to plan</h2>

	<div class="-mx-1 mt-2 flex gap-1.5 overflow-x-auto px-1 pb-1">
		{#each savingsAccounts as a (a.id)}
			{@const c = savingsChip(a)}
			<button
				type="button"
				class="{chipClass} {chipOn(c) ? on : off}"
				aria-pressed={chipOn(c)}
				onclick={() => choose(c)}>{a.name}</button
			>
		{:else}
			{@const c = newSavings}
			<button
				type="button"
				class="{chipClass} {chipOn(c) ? on : off}"
				aria-pressed={chipOn(c)}
				onclick={() => choose(c)}>Savings</button
			>
		{/each}
		{#each debtAccounts as a (a.id)}
			{@const c = debtChip(a)}
			<button
				type="button"
				class="{chipClass} {chipOn(c) ? on : off}"
				aria-pressed={chipOn(c)}
				onclick={() => choose(c)}>{a.name}</button
			>
		{/each}
		{#if otherAccounts.length}
			{@const c = another}
			<button
				type="button"
				class="{chipClass} {chipOn(c) ? on : off}"
				aria-pressed={chipOn(c)}
				onclick={() => choose(c)}>Another account</button
			>
		{/if}
		{#each openBills as b (`${b.billId}|${b.dueDate}`)}
			{@const key = `${b.billId}|${b.dueDate}`}
			<form method="POST" action="?/addLine" use:enhance={addBill(key)} class="flex shrink-0">
				<input type="hidden" name="paycheckId" value={paycheckId} />
				<input type="hidden" name="kind" value="bill" />
				<input type="hidden" name="billId" value={b.billId} />
				<input type="hidden" name="dueDate" value={b.dueDate} />
				<button
					class="{chipClass} border-warning/40 bg-warning-tint text-warning-ink"
					disabled={addingBills.includes(key)}>{b.name} {formatMoney(b.amountMinor)}</button
				>
			</form>
		{/each}
	</div>

	<form
		method="POST"
		action="?/addLine"
		class="mt-2 space-y-3"
		use:enhance={add}
		bind:this={formEl}
		onfocusin={reveal}
		oninput={reveal}
	>
		<input type="hidden" name="paycheckId" value={paycheckId} />
		{#if chip === null}
			<input type="hidden" name="kind" value="spending" />
		{:else if chip.kind === 'debt'}
			<input type="hidden" name="kind" value="debt" />
			<input type="hidden" name="toAccountId" value={chip.accountId} />
		{:else}
			<!-- A savings chip; "Savings" with no savings account creates one on the server. -->
			<input type="hidden" name="kind" value="savings" />
			{#if chip.kind === 'savings'}
				<input type="hidden" name="toAccountId" value={chip.accountId} />
			{:else if chip.kind === 'other'}
				<input type="hidden" name="toAccountId" value={otherId} />
			{/if}
		{/if}

		{#if chip?.kind === 'other'}
			<div>
				<label class="label" for="other-{uid}">Account</label>
				<select class="input" id="other-{uid}" bind:value={otherId}>
					<option value="" disabled>Pick an account</option>
					{#each otherAccounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
				</select>
			</div>
		{/if}

		<div class="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-2">
			<div>
				<label class="label" for="what-{uid}">What's it for?</label>
				<input
					class="input"
					id="what-{uid}"
					name="label"
					placeholder="e.g. Mom's birthday gift"
					autocomplete="off"
					bind:value={name}
					bind:this={nameInput}
				/>
			</div>
			<div>
				<label class="label" for="much-{uid}">How much?</label>
				<input
					class="input text-right tabular-nums"
					id="much-{uid}"
					name="amount"
					inputmode="decimal"
					autocomplete="off"
					placeholder="0.00"
					bind:value={amountText}
					bind:this={amountInput}
				/>
			</div>
		</div>

		<!-- The hint's line is kept while empty, so typing an amount doesn't push "Add" down. -->
		<p
			class="-mt-1.5 min-h-4 text-right text-xs font-semibold {left < 0
				? 'text-danger'
				: 'text-muted'}"
		>
			{#if amount !== null}
				{left < 0
					? `${formatMoney(-left)} over after this`
					: `${formatMoney(left)} left after this`}
			{/if}
		</p>

		{#if freeText && name.trim()}
			<DayChips bind:value={dueDate} {from} {until} {today} label="When? (optional)" />
		{/if}

		{#if error}<p class="error" role="alert">{error}</p>{/if}

		<button class="btn w-full" disabled={!ready} bind:this={addButton} data-testid="add-button"
			>Add</button
		>
	</form>
</section>
