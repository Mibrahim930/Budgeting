<script lang="ts">
	import { enhance } from '$app/forms';
	import { formatMoney, parseMoney } from '$lib/money';

	let {
		amountText = $bindable(),
		savedAmountMinor,
		billsMinor,
		plannedMinor = null,
		received = false,
		formId = null,
		paycheckId = null,
		onsaved
	}: {
		/** What is typed in "Paycheck amount"; owned by the sheet so other parts see it live. */
		amountText: string;
		/** The saved (or suggested) amount; used while the field can't be read. Null: none yet. */
		savedAmountMinor: number | null;
		/** Bills counted against this paycheck. */
		billsMinor: number;
		/** Everything else planned; null on a draft (the caption then names only the bills). */
		plannedMinor?: number | null;
		/** "Paycheck received" is checked off: the amount is locked and shown as text (A3). */
		received?: boolean;
		/** Draft: the start-plan form the amount field belongs to. */
		formId?: string | null;
		/** Saved plan: the amount saves on change through `?/updatePaycheck`. */
		paycheckId?: string | null;
		/** Called after a save, so the sheet can put the server's value back. */
		onsaved?: () => void;
	} = $props();

	const uid = $props.id();
	const amount = $derived(Math.abs(parseMoney(amountText) ?? savedAmountMinor ?? 0));
	const items = $derived(billsMinor + (plannedMinor ?? 0));
	const left = $derived(amount - items);
	const over = $derived(left < 0);
	/** Bar segments as shares of the paycheck, or of everything planned when that is more. */
	const scale = $derived(Math.max(amount, items, 1));
	const pct = (cents: number) => `${Math.max(0, (cents / scale) * 100)}%`;

	const submitForm = (e: Event) => (e.currentTarget as HTMLInputElement).form?.requestSubmit();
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
				<form
					method="POST"
					action="?/updatePaycheck"
					use:enhance={() =>
						async ({ update }) => {
							await update({ reset: false });
							onsaved?.();
						}}
				>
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
	<div class="mt-3 flex h-1.5 overflow-hidden rounded-full bg-ground" aria-hidden="true">
		<span class="block h-full bg-series-bills" style:width={pct(billsMinor)}></span>
		<span class="block h-full bg-accent" style:width={pct(plannedMinor ?? 0)}></span>
	</div>
	<p class="mt-1.5 text-[11px] text-muted">
		{formatMoney(billsMinor)} for bills{plannedMinor === null
			? ''
			: ` · ${formatMoney(plannedMinor)} planned`}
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
			bind:value={amountText}
			onchange={paycheckId ? submitForm : undefined}
		/>
	</span>
{/snippet}
