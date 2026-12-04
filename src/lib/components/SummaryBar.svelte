<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { onMount } from 'svelte';
	import { formatMoney } from '$lib/money';
	import type { PlanSplit } from '$lib/planner/plan-math';
	import { notSaved, refresh } from './save-in-place';

	let {
		amountText = $bindable(),
		split,
		showPlanned = false,
		received = false,
		formId = null,
		paycheckId = null,
		savedText = '',
		error = '',
		stamp = null,
		oninput,
		onsaved
	}: {
		/** What is typed in "Paycheck amount"; owned by the sheet so other parts see it live. */
		amountText: string;
		/**
		 * The sheet's live figures (spec 5.6, `planSplit`): bills, everything else planned (including
		 * what is typed in "Add to plan") and what is left. The paycheck is their sum.
		 */
		split: PlanSplit;
		/** A saved plan: the caption also names what is planned besides bills. */
		showPlanned?: boolean;
		/** "Paycheck received" is checked off: the amount is locked and shown as text (A3). */
		received?: boolean;
		/** Draft: the start-plan form the amount field belongs to. */
		formId?: string | null;
		/** Saved plan: the amount saves on change through `?/updatePaycheck`. */
		paycheckId?: string | null;
		/** Saved plan: the amount as saved, as the field shows it. */
		savedText?: string;
		/** A refused amount from the draft's "Plan this paycheck". */
		error?: string;
		/** The plan's data as loaded: a refused amount's message goes when a later save brings new data. */
		stamp?: unknown;
		/** Called as the amount is typed (a refused amount's message then goes). */
		oninput?: () => void;
		/**
		 * Called after a save (`ok`) or a refused one with the amount that was sent, so the sheet can
		 * put the server's value back.
		 */
		onsaved?: (sent: string, ok: boolean) => void;
	} = $props();

	const uid = $props.id();
	const items = $derived(split.bills + split.planned);
	const amount = $derived(split.left + items);
	const left = $derived(split.left);
	const over = $derived(left < 0);
	/** Bar segments as shares of the paycheck, or of everything planned when that is more. */
	const scale = $derived(Math.max(amount, items, 1));
	const billsShown = $derived(over ? Math.min(split.bills, Math.max(amount, 0)) : split.bills);
	const plannedShown = $derived(
		over ? Math.max(0, Math.min(split.planned, amount - billsShown)) : split.planned
	);
	const pct = (cents: number) => `${Math.max(0, (cents / scale) * 100)}%`;

	/** A refused amount on a saved plan: shown here, in the pinned bar, under the field (A17). */
	let refused = $state.raw<{ message: string; on: unknown } | null>(null);
	const shownError = $derived((refused && refused.on === stamp ? refused.message : '') || error);

	const submitForm = (e: Event) => (e.currentTarget as HTMLInputElement).form?.requestSubmit();

	/** The amount being saved: Enter submits the form and the change event would submit it again. */
	let sending: string | null = null;
	const saveAmount: SubmitFunction = ({ formData, cancel }) => {
		const sent = String(formData.get('amount') ?? '');
		if (sending === sent) return cancel();
		sending = sent;
		return async ({ result }) => {
			sending = null;
			const message = notSaved(result);
			if (message) {
				refused = { message, on: stamp };
				onsaved?.(sent, false);
				return;
			}
			refused = null;
			// Not enhance's update(): its focus reset would blur the field the person moved on to.
			await refresh(result);
			onsaved?.(sent, true);
		};
	};

	// An amount typed before the page was ready is kept by the binding; on a saved plan, if the
	// person has already left the field, its change event is gone, so save it now (as a row does).
	let amountInput = $state<HTMLInputElement>();
	onMount(() => {
		if (!paycheckId || !amountInput || amountInput === document.activeElement) return;
		if (amountInput.value !== savedText) amountInput.form?.requestSubmit();
	});
</script>

<div
	class="sticky top-0 z-[5] -mx-4 border-b border-hairline bg-surface px-4 pt-3 pb-3 shadow-lift md:top-14 md:mx-0 md:rounded-card md:border"
	data-testid="summary-bar"
>
	<div class="flex items-end justify-between gap-3">
		<div class="min-w-0">
			{#if received}
				<p class="text-xs font-bold text-muted">Paycheck</p>
				<p class="mt-1 text-[22px] leading-tight font-extrabold tabular-nums">
					{formatMoney(amount)}
				</p>
				<p class="text-[11px] font-bold text-good">Received</p>
			{:else if paycheckId}
				<form method="POST" action="?/updatePaycheck" use:enhance={saveAmount}>
					<input type="hidden" name="paycheckId" value={paycheckId} />
					{@render field()}
				</form>
			{:else}
				{@render field()}
			{/if}
		</div>
		<div class="shrink-0 text-right">
			<p
				class="text-[26px] leading-none font-extrabold tracking-tight tabular-nums {over
					? 'text-danger'
					: 'text-ink'}"
				data-testid="left-to-allocate"
			>
				{formatMoney(left)}
			</p>
			<p class="mt-1 text-xs font-bold {over ? 'text-danger' : 'text-muted'}">
				{over ? 'over' : 'left to spend'}
			</p>
			<p class="text-[11px] text-muted">of {formatMoney(amount)}</p>
		</div>
	</div>
	{#if shownError}
		<p class="error mt-2 py-1.5 text-xs" role="alert">{shownError}</p>
	{/if}
	<div class="mt-3 flex h-1.5 overflow-hidden rounded-full bg-ground" aria-hidden="true">
		<span class="block h-full bg-warning" style:width={pct(billsShown)}></span>
		<span class="block h-full bg-accent" style:width={pct(plannedShown)}></span>
		{#if over}<span class="block h-full bg-danger" style:width={pct(-left)}></span>{/if}
	</div>
	<p class="mt-1.5 text-[11px] text-muted">
		{formatMoney(split.bills)} for bills{showPlanned
			? ` · ${formatMoney(split.planned)} planned`
			: ''}
	</p>
</div>

{#snippet field()}
	<label class="block text-xs font-bold text-muted" for="paycheck-amount-{uid}">Paycheck</label>
	<span class="mt-0.5 flex items-center gap-0.5 text-[22px] font-extrabold">
		<span aria-hidden="true" class="text-muted">$</span>
		<input
			id="paycheck-amount-{uid}"
			class="w-36 rounded-control border border-hairline bg-surface px-2 py-1 text-[22px] leading-tight font-extrabold tabular-nums focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none"
			name="amount"
			form={formId}
			inputmode="decimal"
			autocomplete="off"
			placeholder="0.00"
			aria-label="Paycheck amount"
			required
			bind:this={amountInput}
			bind:value={amountText}
			oninput={() => {
				refused = null;
				oninput?.();
			}}
			onchange={paycheckId ? submitForm : undefined}
		/>
	</span>
{/snippet}
