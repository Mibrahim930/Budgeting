<script lang="ts">
	import { enhance } from '$app/forms';
	import type { BillAddedText } from '$lib/planner/describe';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { tick } from 'svelte';
	import CategorySelect from './CategorySelect.svelte';
	import { revealBelowPinned } from './save-in-place';
	import type { CategoryGroupOption } from './types';

	let {
		accounts,
		groups,
		action,
		today,
		initialDate = null,
		defaultAccountId = null,
		error = null,
		onsaved,
		suggest = false,
		nested = false,
		autofocus = false
	}: {
		/** The person's open accounts, with their type. */
		accounts: { id: string; name: string; type: string; archived?: boolean }[];
		groups: CategoryGroupOption[];
		/** The form action, e.g. `?/addBill`. */
		action: string;
		/** The server's today: "Next charge" starts on it unless `initialDate` is given. */
		today: string;
		/** The day tapped on the calendar. */
		initialDate?: string | null;
		/** The account a bill is paid from unless another is picked (the server's default). */
		defaultAccountId?: string | null;
		/** A refused save from the page's form result (without JavaScript). */
		error?: string | null;
		/** After a save: what the server said it did (absent when the action redirected). */
		onsaved?: (added: BillAddedText | null) => void;
		/** Offer the name chips (only while the person has no bills). */
		suggest?: boolean;
		/** Inside another card: drop the form's own card frame. */
		nested?: boolean;
		/** Put the cursor in "Name" when the form appears. */
		autofocus?: boolean;
	} = $props();

	const uid = $props.id();
	const id = (k: string) => `qb-${k}-${uid}`;

	const REPEATS = [
		{ value: 'monthly', label: 'Every month' },
		{ value: 'weekly', label: 'Every week' },
		{ value: 'biweekly', label: 'Every 2 weeks' },
		{ value: 'yearly', label: 'Every year' },
		{ value: 'once', label: 'Just once' }
	] as const;
	const SUGGESTIONS = ['Rent', 'Phone', 'Gym', 'Netflix', 'Spotify'];

	const open = $derived(accounts.filter((a) => !a.archived));
	const payFrom = $derived(open.filter((a) => a.type !== 'credit' && a.type !== 'loan'));
	const debts = $derived(open.filter((a) => a.type === 'credit' || a.type === 'loan'));

	// One fresh form per save: what was typed is cleared and every choice goes back to its default.
	let round = $state(0);
	let repeat = $state('monthly');
	let name = $state('');
	let localError = $state<string | null>(null);
	let busy = $state(false);
	let nameInput = $state<HTMLInputElement>();
	let amountInput = $state<HTMLInputElement>();
	let errorEl = $state<HTMLElement>();
	const shownError = $derived(localError ?? error);

	// Also after each save, when the fresh form's "Name" takes the cursor for the next bill.
	$effect(() => {
		if (autofocus) nameInput?.focus();
	});

	function pick(suggestion: string) {
		name = suggestion;
		amountInput?.focus();
	}

	/**
	 * A refusal is said at the top of the form, which on a phone can be above the screen (under the
	 * pinned bar once "More options" is open): bring it into view.
	 */
	async function refuse(message: string) {
		localError = message;
		await tick();
		if (errorEl) revealBelowPinned(errorEl);
	}

	const submit: SubmitFunction = () => {
		busy = true;
		localError = null;
		return async ({ result, update }) => {
			busy = false;
			if (result.type === 'failure') {
				await refuse(String(result.data?.error ?? 'Could not add the bill'));
				return;
			}
			if (result.type === 'error') {
				await refuse('Could not add the bill. Check your connection and try again.');
				return;
			}
			await update({ reset: false });
			const added =
				result.type === 'success' ? ((result.data?.billAdded as BillAddedText) ?? null) : null;
			round += 1;
			repeat = 'monthly';
			name = '';
			onsaved?.(added);
		};
	};

	const chip =
		'inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3 text-xs font-bold whitespace-nowrap';
</script>

{#key round}
	<form method="POST" {action} class="@container" use:enhance={submit}>
		<div class="grid gap-3 {nested ? '' : 'card'}">
			{#if shownError}<p class="error" role="alert" bind:this={errorEl}>{shownError}</p>{/if}

			<div>
				<label class="label" for={id('name')}>Name</label>
				<input
					class="input"
					id={id('name')}
					name="name"
					required
					autocomplete="off"
					placeholder="e.g. Rent, Gym, Netflix"
					bind:value={name}
					bind:this={nameInput}
				/>
				{#if suggest}
					<div class="mt-2 flex flex-wrap gap-1.5">
						{#each SUGGESTIONS as s (s)}
							<button
								type="button"
								class="{chip} {name === s
									? 'border-accent bg-accent text-white'
									: 'border-hairline bg-surface text-ink hover:border-accent'}"
								onclick={() => pick(s)}>{s}</button
							>
						{/each}
					</div>
				{/if}
			</div>

			<div class="grid grid-cols-2 gap-3">
				<div>
					<label class="label" for={id('amount')}>Amount</label>
					<input
						class="input tabular-nums"
						id={id('amount')}
						name="amount"
						inputmode="decimal"
						autocomplete="off"
						placeholder="0.00"
						required
						bind:this={amountInput}
					/>
				</div>
				<div>
					<label class="label" for={id('start')}>Next charge</label>
					<input
						class="input"
						id={id('start')}
						name="startDate"
						type="date"
						required
						value={initialDate ?? today}
					/>
				</div>
			</div>

			<fieldset>
				<legend class="label">Repeats</legend>
				<div class="flex flex-wrap gap-1.5">
					{#each REPEATS as r (r.value)}
						<label
							class="{chip} relative has-checked:border-accent has-checked:bg-accent has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-accent/40 border-hairline bg-surface text-ink hover:border-accent"
						>
							<input
								type="radio"
								class="absolute inset-0 m-0 cursor-pointer appearance-none rounded-full opacity-0"
								name="repeat"
								value={r.value}
								bind:group={repeat}
							/>{r.label}
						</label>
					{/each}
				</div>
			</fieldset>

			<details>
				<summary class="cursor-pointer text-sm font-bold text-accent">More options</summary>
				<div class="mt-3 grid gap-3 @md:grid-cols-2">
					{#if payFrom.length > 1}
						<div>
							<label class="label" for={id('account')}>Paid from</label>
							<select
								class="input"
								id={id('account')}
								name="accountId"
								value={defaultAccountId ?? payFrom[0].id}
							>
								{#each payFrom as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
							</select>
						</div>
					{/if}
					<div>
						<label class="label" for={id('category')}>Category</label>
						<CategorySelect {groups} id={id('category')} name="categoryId" />
					</div>
					{#if debts.length}
						<div>
							<label class="label" for={id('payto')}>Pays off</label>
							<select class="input" id={id('payto')} name="payToAccountId" value="">
								<option value="">Nothing</option>
								{#each debts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
							</select>
							<p class="mt-1 text-xs text-muted">Pick a card or loan if this is a payment on it.</p>
						</div>
					{/if}
					{#if repeat !== 'once'}
						<div>
							<label class="label" for={id('end')}>Stops after</label>
							<input class="input" id={id('end')} name="endedAt" type="date" />
							<p class="mt-1 text-xs text-muted">Optional: its last due date.</p>
						</div>
					{/if}
				</div>
			</details>

			<button class="btn w-full" disabled={busy}>Add bill</button>
		</div>
	</form>
{/key}
