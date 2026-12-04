<script lang="ts">
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { dateParts } from '$lib/month';
	import { formatMoney } from '$lib/money';
	import { dayLabelFor, monthName } from '$lib/planner/describe';
	import type { LineDetail, PaycheckDetail } from '$lib/server/repo/paychecks';
	import Money from './Money.svelte';
	import { refresh } from './save-in-place';

	// Check off mode (spec 4.3): the only place money is recorded. Only the box toggles; each tick
	// says what it recorded, with an Undo.
	let {
		paycheck,
		lines,
		subOf,
		today
	}: {
		paycheck: PaycheckDetail;
		/** The plan's items in the order the sheet shows them. */
		lines: LineDetail[];
		/** The sub-text the sheet gives an item ("to Savings", "Mon, Dec 7"). */
		subOf: (l: LineDetail) => string;
		/** YYYY-MM-DD, sent with each tick (transfers are dated the day they're ticked). */
		today: string;
	} = $props();

	const day = (d: string) => dayLabelFor(d, today);
	const note = $derived(
		'Tick each one when the money has really moved. This updates your balances.' +
			(today < paycheck.date ? ` Payday isn't until ${day(paycheck.date)}.` : '')
	);
	/** "Jan 9" */
	const monthDay = (date: string) => {
		const { m, d } = dateParts(date);
		return `${monthName(m)} ${d}`;
	};

	type Undo = { action: 'unconfirmLine' | 'unconfirmIncome'; id: string };
	let status = $state<{ message: string; undo: Undo | null } | null>(null);
	let error = $state('');

	/** Boxes with a tick on its way: a second tap is ignored rather than sent as a second tick. */
	const pending = new WeakSet<HTMLFormElement>();
	let list = $state<HTMLElement>();
	/** A tick: say what it recorded; a refusal puts the box back and says why. */
	const tickBox: SubmitFunction = ({ formElement, cancel }) => {
		const box = formElement.querySelector<HTMLInputElement>('input[type="checkbox"]');
		if (pending.has(formElement)) {
			// Put the box back as the first tap left it.
			if (box) box.checked = !box.checked;
			return cancel();
		}
		pending.add(formElement);
		error = '';
		return async ({ result }) => {
			pending.delete(formElement);
			if (result.type === 'failure' || result.type === 'error') {
				if (box) box.checked = !box.checked;
				error =
					result.type === 'failure'
						? String(result.data?.error ?? 'Could not save that')
						: 'Could not save that';
				return;
			}
			// Not enhance's update(): its focus reset would take focus off the box just ticked.
			await refresh(result);
			const data = result.type === 'success' ? result.data : undefined;
			status =
				typeof data?.message === 'string'
					? { message: data.message, undo: (data.undo as Undo | undefined) ?? null }
					: null;
		};
	};
	const undoIt: SubmitFunction =
		({ formData }) =>
		async ({ result }) => {
			if (result.type === 'failure' || result.type === 'error') {
				error =
					result.type === 'failure'
						? String(result.data?.error ?? 'Could not undo that')
						: 'Could not undo that';
				return;
			}
			await refresh(result);
			status = null;
			// Undo goes away with its message: focus returns to the box it unticked.
			const id = String(formData.get('id') ?? formData.get('paycheckId') ?? '');
			list
				?.querySelector<HTMLInputElement>(`input[type="checkbox"][data-box="${id}"]`)
				?.focus({ preventScroll: true });
		};
	const keep: SubmitFunction =
		() =>
		async ({ update }) =>
			update({ reset: false });

	const submitForm = (e: Event) => (e.currentTarget as HTMLInputElement).form?.requestSubmit();

	const box = 'h-[22px] w-[22px] shrink-0 accent-accent';
	const chipClass =
		'mt-1.5 inline-flex flex-wrap items-center gap-x-1 rounded-control bg-tonal px-2 py-1 text-[11px] font-semibold text-accent';
	const linkClass = 'shrink-0 font-extrabold underline hover:text-accent-strong';
</script>

<section class="card-raised" aria-labelledby="check-heading-{paycheck.id}">
	<h2 id="check-heading-{paycheck.id}" class="sr-only">Check off</h2>
	<p class="text-sm text-muted">
		{note}
	</p>

	{#if status}
		<div
			class="mt-3 flex items-center gap-3 rounded-control bg-good-tint px-3 py-2 text-sm text-ink"
			role="status"
		>
			<p class="min-w-0 grow font-semibold">{status.message}</p>
			{#if status.undo}
				<form method="POST" action="?/{status.undo.action}" use:enhance={undoIt} class="shrink-0">
					<input
						type="hidden"
						name={status.undo.action === 'unconfirmIncome' ? 'paycheckId' : 'id'}
						value={status.undo.id}
					/>
					<button class="text-sm font-extrabold text-accent underline">Undo</button>
				</form>
			{/if}
		</div>
	{/if}
	{#if error}<p class="error mt-3" role="alert">{error}</p>{/if}

	<ul class="mt-3 divide-y divide-hairline" aria-label="Plan checklist" bind:this={list}>
		<li class="flex items-start gap-3 py-3">
			<form
				method="POST"
				action={paycheck.incomeConfirmed ? '?/unconfirmIncome' : '?/confirmIncome'}
				use:enhance={tickBox}
				class="flex pt-0.5"
			>
				<input type="hidden" name="paycheckId" value={paycheck.id} />
				<input
					type="checkbox"
					class={box}
					aria-label="Paycheck received"
					data-box={paycheck.id}
					checked={paycheck.incomeConfirmed}
					onchange={submitForm}
				/>
			</form>
			<!-- Not a <label>: only the checkbox records. No amount field or ✕ here, so no spare columns. -->
			<div class="min-w-0 grow">
				<div class="flex items-baseline justify-between gap-3">
					<span class="text-sm font-bold">Paycheck received</span>
					<span class="shrink-0 text-sm font-extrabold text-good tabular-nums">
						{#if paycheck.incomeTxnId}
							<a href="/transactions/{paycheck.incomeTxnId}" class="hover:underline">
								+<Money cents={paycheck.amountMinor} />
							</a>
						{:else}
							+<Money cents={paycheck.amountMinor} />
						{/if}
					</span>
				</div>
				<span class="block text-[11px] text-muted">
					into {paycheck.accountName} · {day(paycheck.date)}
				</span>
				{#if !paycheck.incomeConfirmed && paycheck.matches.income}
					{@const m = paycheck.matches.income}
					<form method="POST" action="?/linkIncome" use:enhance={keep} class={chipClass}>
						<input type="hidden" name="paycheckId" value={paycheck.id} />
						<input type="hidden" name="txnId" value={m.txnId} />
						<span>Looks received on {monthDay(m.date)} —</span>
						<button class={linkClass} title="Link {m.payeeName ?? m.description ?? 'transaction'}"
							>Link</button
						>
					</form>
				{/if}
			</div>
		</li>

		{#each lines as l (l.id)}
			{@const done = l.status === 'done'}
			{@const match = done ? undefined : paycheck.matches.lines[l.id]}
			<li class="flex items-start gap-3 py-3">
				<form
					method="POST"
					action={done ? '?/unconfirmLine' : '?/confirmLine'}
					use:enhance={tickBox}
					class="flex pt-0.5"
				>
					<input type="hidden" name="id" value={l.id} />
					<input type="hidden" name="date" value={today} />
					<input
						type="checkbox"
						class={box}
						aria-label={l.label}
						data-box={l.id}
						checked={done}
						onchange={submitForm}
					/>
				</form>
				<div class="min-w-0 grow">
					<div class="flex items-baseline justify-between gap-3">
						<span class="min-w-0 text-sm font-bold break-words {done ? 'text-muted' : ''}">
							{l.label}
						</span>
						<span class="shrink-0 text-sm font-extrabold tabular-nums">
							{#if done && l.txnId && l.txnOrigin === 'linked'}
								<span class="mr-1 text-[11px] font-semibold text-muted">linked</span>
							{/if}
							{#if done && l.txnId}
								<a href="/transactions/{l.txnId}" class="hover:underline" title="View transaction">
									<Money cents={l.amountMinor} />
								</a>
							{:else}
								<Money cents={l.amountMinor} />
							{/if}
						</span>
					</div>
					{#if l.kind === 'spending' && l.spentMinor !== null}
						<span class="block text-[11px] text-muted">
							spent {formatMoney(l.spentMinor)} of {formatMoney(l.amountMinor)}
						</span>
					{:else if subOf(l)}
						<span class="block text-[11px] text-muted">{subOf(l)}</span>
					{/if}
					{#if match}
						<form method="POST" action="?/linkLine" use:enhance={keep} class={chipClass}>
							<input type="hidden" name="id" value={l.id} />
							<input type="hidden" name="txnId" value={match.txnId} />
							<input type="hidden" name="partnerTxnId" value={match.partnerTxnId ?? ''} />
							<span>
								Looks paid on {monthDay(match.date)} · {formatMoney(Math.abs(match.amountMinor))} —
							</span>
							<button
								class={linkClass}
								title="Link {match.payeeName ?? match.description ?? 'transaction'}">Link</button
							>
						</form>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
</section>
