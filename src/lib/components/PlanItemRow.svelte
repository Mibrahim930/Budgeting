<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { notSaved, refresh } from './save-in-place';
	import { dayLabelFor } from '$lib/planner/describe';
	import type { LineDetail } from '$lib/server/repo/paychecks';
	import DayChips from './DayChips.svelte';
	import Money from './Money.svelte';

	// One item of a saved plan in Plan mode (spec 4.2 items 4-5, 4.4): the name opens the editor
	// under the row, the amount saves on change, ✕ removes it. Nothing here records money.
	let {
		line,
		sub = '',
		amountText,
		ondraft,
		serverError = null,
		from,
		until,
		today
	}: {
		line: LineDetail;
		/** "by Mon, Dec 7", "to Savings", "Visa payment", a bill's day, or nothing. */
		sub?: string;
		/** The amount as typed (or the saved one). */
		amountText: string;
		/** Report what is typed; null puts the saved amount back. */
		ondraft: (text: string | null) => void;
		/** A refused save for this row from a page without JavaScript (`form.lineId`). */
		serverError?: string | null;
		/** The plan's payday and next payday, for the "When?" chips. */
		from: string;
		until: string;
		today: string;
	} = $props();

	const uid = $props.id();
	const bill = $derived(line.kind === 'bill');
	const done = $derived(line.status === 'done');
	/** A free-text item (stored as spending) can be given a day. */
	const freeText = $derived(line.kind === 'spending');

	let open = $state(false);
	/**
	 * A refusal's message, kept with the line data it was refused on: the next save anywhere on the
	 * sheet brings new data, and the message goes with it (the old value is back by then). Raw, so
	 * `on` stays the very object it is compared with rather than a proxy of it.
	 */
	let refused = $state.raw<{ message: string; on: LineDetail } | null>(null);
	const shownError = $derived(
		(refused && refused.on === line ? refused.message : '') || serverError || ''
	);
	let dueDate = $state('');
	/** The amount being saved: Enter submits the form and the change event would submit it again. */
	let sending: string | null = null;

	/** The amount field: saved on change. Refused: the message under this row, the old value back. */
	const saveAmount: SubmitFunction = ({ formData, cancel }) => {
		const sent = String(formData.get('amount') ?? '');
		if (sending === sent) return cancel();
		sending = sent;
		refused = null;
		return async ({ result }) => {
			sending = null;
			const message = notSaved(result);
			if (message) {
				refused = { message, on: line };
				ondraft(null);
				return;
			}
			await refresh(result);
			// Only this row's draft goes, and only if nothing more was typed in it meanwhile.
			if (amountText === sent) ondraft(null);
		};
	};

	/** Rename, re-date, remove or skip: refused, the message goes under this row. */
	const save =
		(after?: () => void): SubmitFunction =>
		() => {
			refused = null;
			return async ({ result }) => {
				const message = notSaved(result);
				if (message) {
					refused = { message, on: line };
					return;
				}
				await refresh(result);
				if (result.type === 'success') after?.();
			};
		};

	const submitForm = (e: Event) => (e.currentTarget as HTMLInputElement).form?.requestSubmit();

	function toggle() {
		open = !open;
		dueDate = line.dueDate ?? '';
	}
</script>

<li class="py-2.5">
	<div class="flex items-center gap-3">
		<div class="min-w-0 grow">
			{#if done}
				<span class="block text-sm font-bold break-words text-ink">{line.label}</span>
			{:else}
				<button
					type="button"
					class="block text-left text-sm font-bold break-words text-ink hover:underline"
					aria-expanded={open}
					aria-controls="edit-{uid}"
					onclick={toggle}>{line.label}</button
				>
			{/if}
			{#if sub}<span class="block text-[11px] opacity-80">{sub}</span>{/if}
		</div>
		{#if done}
			<span class="shrink-0 text-xs font-bold text-good">{bill ? 'Paid ✓' : 'Done ✓'}</span>
			<span class="shrink-0 text-sm font-extrabold text-ink tabular-nums">
				<Money cents={line.amountMinor} />
			</span>
		{:else}
			<form method="POST" action="?/updateLine" use:enhance={saveAmount} class="shrink-0">
				<input type="hidden" name="id" value={line.id} />
				<input
					class="input min-h-9 w-24 py-1 text-right font-extrabold tabular-nums"
					name="amount"
					inputmode="decimal"
					autocomplete="off"
					aria-label="Amount for {line.label}"
					aria-invalid={shownError ? 'true' : undefined}
					value={amountText}
					oninput={(e) => {
						refused = null;
						ondraft(e.currentTarget.value);
					}}
					onchange={submitForm}
				/>
			</form>
			{#if !bill}
				<form method="POST" action="?/removeLine" use:enhance={save()} class="shrink-0">
					<input type="hidden" name="id" value={line.id} />
					<button
						class="flex h-8 w-8 items-center justify-center rounded-full bg-ground text-sm text-muted hover:bg-danger-tint hover:text-danger"
						aria-label="Remove {line.label}"
						title="Remove">✕</button
					>
				</form>
			{/if}
		{/if}
	</div>

	{#if shownError}
		<p class="error mt-2" role="alert">{shownError}</p>
	{/if}

	{#if open && !done}
		<div id="edit-{uid}" class="mt-2 rounded-control bg-ground p-3 text-sm text-ink">
			{#if bill}
				<p>
					This changes only this paycheck.
					{#if line.billId}<a class="link" href="/bills/{line.billId}">Edit the bill</a>{/if}
				</p>
				<form
					method="POST"
					action="?/removeLine"
					class="mt-2"
					use:enhance={save(() => (open = false))}
				>
					<input type="hidden" name="id" value={line.id} />
					<button class="btn-secondary btn-sm">Skip this time</button>
				</form>
				{#if line.billId && line.dueDate}
					<p class="mt-2 text-xs text-muted">
						It will still be due {dayLabelFor(line.dueDate, today)}, and you'll see a warning here
						until it's in a plan.
					</p>
				{/if}
			{:else}
				<form
					method="POST"
					action="?/updateLine"
					class="space-y-3"
					use:enhance={save(() => (open = false))}
				>
					<input type="hidden" name="id" value={line.id} />
					<div>
						<label class="label" for="name-{uid}">Name</label>
						<input class="input" id="name-{uid}" name="label" value={line.label} required />
					</div>
					{#if freeText}
						<DayChips bind:value={dueDate} {from} {until} {today} label="When?" noDate />
					{/if}
					<button class="btn btn-sm">Save</button>
				</form>
				<form
					method="POST"
					action="?/removeLine"
					class="mt-3 border-t border-hairline pt-3"
					use:enhance={save()}
				>
					<input type="hidden" name="id" value={line.id} />
					<button class="text-sm font-bold text-danger hover:underline">Remove from plan</button>
				</form>
			{/if}
		</div>
	{/if}
</li>
