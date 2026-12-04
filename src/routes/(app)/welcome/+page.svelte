<script lang="ts">
	import { enhance } from '$app/forms';
	import { tick } from 'svelte';

	let { form } = $props();

	type BillRow = { key: number; name: string; amount: string; nextDate: string };
	type SavingsRow = { name: string; balance: string };
	type DebtRow = { name: string; type: 'credit' | 'loan'; owed: string };

	const FREQUENCIES = [
		{ value: 'weekly', label: 'Every week' },
		{ value: 'biweekly', label: 'Every 2 weeks' },
		{ value: 'semimonthly', label: 'Twice a month' },
		{ value: 'monthly', label: 'Once a month' }
	] as const;
	const SUGGESTIONS = ['Rent', 'Phone', 'Gym', 'Netflix', 'Spotify'];

	let frequency = $state('biweekly');
	let anchorDate = $state('');
	// Twice a month: the two days follow the payday typed until the person edits them.
	let semiDay1 = $state(1);
	let semiDay2 = $state(15);
	let semiEdited = false;
	// The payday typed is one of the two: the 9th gives the 9th and 15th, the 20th the 15th and 20th.
	$effect(() => {
		if (frequency !== 'semimonthly' || semiEdited) return;
		const d = Number(anchorDate.slice(8, 10));
		if (!d) return;
		[semiDay1, semiDay2] = d < 15 ? [d, 15] : d > 15 ? [15, d] : [1, 15];
	});
	let bills = $state<BillRow[]>([]);
	let savings = $state<SavingsRow[]>([]);
	let debts = $state<DebtRow[]>([]);
	let busy = $state(false);
	/** The request itself failed (a dropped connection, a server error): say so and keep the form. */
	let sendError = $state('');

	let nextKey = 0;
	const nameInputs: Record<number, HTMLInputElement> = {};
	const amountInputs: Record<number, HTMLInputElement> = {};

	/** A suggestion is offered until a row has its name. */
	const suggestions = $derived(
		SUGGESTIONS.filter((s) => !bills.some((b) => b.name.trim().toLowerCase() === s.toLowerCase()))
	);
	const billsJson = $derived(
		JSON.stringify(bills.map(({ name, amount, nextDate }) => ({ name, amount, nextDate })))
	);

	/** A chip's row starts with its name, so the cursor goes to the amount; "+ Add another" to the name. */
	async function addBill(name = '') {
		const key = nextKey++;
		bills.push({ key, name, amount: '', nextDate: '' });
		await tick();
		(name ? amountInputs[key] : nameInputs[key])?.focus();
	}

	const addSavings = () => savings.push({ name: '', balance: '' });
	const addDebt = () => debts.push({ name: '', type: 'credit', owed: '' });

	const chip =
		'relative inline-flex min-h-11 md:min-h-9 cursor-pointer items-center rounded-full border border-hairline bg-surface px-3 text-xs font-bold whitespace-nowrap text-ink hover:border-accent';
</script>

<div class="mx-auto max-w-2xl">
	<h1 class="display">Let's set up your paydays</h1>
	<p class="mt-1 mb-4 text-sm text-muted">
		Two quick things, then you can plan your first paycheck. Everything can be changed later.
	</p>

	<form
		method="POST"
		class="space-y-4"
		use:enhance={() => {
			busy = true;
			sendError = '';
			return async ({ result, update }) => {
				busy = false;
				if (result.type === 'error') {
					sendError = 'Could not finish setup. Check your connection and try again.';
					return;
				}
				await update({ reset: false });
			};
		}}
	>
		<section class="card" aria-labelledby="w-pay-heading">
			<h2 id="w-pay-heading" class="mb-3 text-sm font-extrabold">1. Your pay</h2>
			<div class="grid gap-4 sm:grid-cols-2">
				<div>
					<label class="label" for="w-anchor">When is your next payday?</label>
					<input
						class="input"
						id="w-anchor"
						name="anchorDate"
						type="date"
						bind:value={anchorDate}
						required
						aria-describedby="w-anchor-hint"
					/>
					<p id="w-anchor-hint" class="mt-1 text-xs text-muted">
						Already paid this week? Pick the day you got it.
					</p>
				</div>
				<div>
					<label class="label" for="w-amount">How much do you get paid?</label>
					<input
						class="input tabular-nums"
						id="w-amount"
						name="amount"
						inputmode="decimal"
						autocomplete="off"
						placeholder="0.00"
						required
						aria-describedby="w-amount-hint"
					/>
					<p id="w-amount-hint" class="mt-1 text-xs text-muted">
						Your usual take-home amount. You can change it for any paycheck.
					</p>
				</div>
				<fieldset class="sm:col-span-2">
					<legend class="label">How often?</legend>
					<div class="flex flex-wrap gap-1.5">
						{#each FREQUENCIES as f (f.value)}
							<label
								class="{chip} has-checked:border-accent has-checked:bg-accent has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-accent/40"
							>
								<input
									type="radio"
									class="absolute inset-0 m-0 cursor-pointer appearance-none rounded-full opacity-0"
									name="frequency"
									value={f.value}
									bind:group={frequency}
								/>{f.label}
							</label>
						{/each}
					</div>
				</fieldset>
				{#if frequency === 'semimonthly'}
					<div class="grid grid-cols-2 items-end gap-3 sm:col-span-2">
						<div>
							<label class="label" for="w-semi1">First payday of the month</label>
							<input
								class="input"
								id="w-semi1"
								name="semiDay1"
								type="number"
								min="1"
								max="31"
								bind:value={semiDay1}
								oninput={() => (semiEdited = true)}
							/>
						</div>
						<div>
							<label class="label" for="w-semi2">Second payday of the month</label>
							<input
								class="input"
								id="w-semi2"
								name="semiDay2"
								type="number"
								min="1"
								max="31"
								bind:value={semiDay2}
								oninput={() => (semiEdited = true)}
							/>
						</div>
					</div>
				{/if}
			</div>
		</section>

		<section class="card" aria-labelledby="w-bills-heading">
			<h2 id="w-bills-heading" class="mb-1 text-sm font-extrabold">2. What comes out regularly?</h2>
			<p class="mb-3 text-sm text-muted">
				Bills and subscriptions that charge you on a schedule. You'll be warned about each one
				before payday.
			</p>
			<input type="hidden" name="bills" value={billsJson} />
			{#if suggestions.length}
				<div class="mb-3 flex flex-wrap gap-1.5">
					{#each suggestions as s (s)}
						<button type="button" class={chip} onclick={() => addBill(s)}>{s}</button>
					{/each}
				</div>
			{/if}
			{#if bills.length}
				<ul class="mb-3 space-y-3">
					{#each bills as row, i (row.key)}
						{@const named = !!row.name.trim()}
						<!-- A row with an amount or a date needs its name, or the server would skip it silently. -->
						{@const started = !!row.amount.trim() || !!row.nextDate}
						<li
							class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
						>
							<div class="col-span-3 sm:col-span-1">
								<label class="label" for="w-bill-name-{row.key}">
									<span class="sr-only">Bill name</span><span aria-hidden="true">Name</span>
								</label>
								<input
									class="input"
									id="w-bill-name-{row.key}"
									bind:value={row.name}
									bind:this={nameInputs[row.key]}
									placeholder="e.g. Rent, Gym, Netflix"
									autocomplete="off"
									required={started}
								/>
							</div>
							<!-- Below 360px the date gets its own line, so the whole date shows. -->
							<div class="max-[360px]:col-span-2">
								<label class="label" for="w-bill-amount-{row.key}">
									<span class="sr-only">Bill amount</span><span aria-hidden="true">Amount</span>
								</label>
								<input
									class="input tabular-nums"
									id="w-bill-amount-{row.key}"
									bind:value={row.amount}
									bind:this={amountInputs[row.key]}
									inputmode="decimal"
									autocomplete="off"
									placeholder="0.00"
									required={named}
								/>
							</div>
							<div class="max-[360px]:order-last max-[360px]:col-span-3">
								<label class="label" for="w-bill-date-{row.key}">
									<span class="sr-only">Next charge date</span><span aria-hidden="true"
										>Next charge</span
									>
								</label>
								<input
									class="input"
									id="w-bill-date-{row.key}"
									type="date"
									bind:value={row.nextDate}
									required={named}
								/>
							</div>
							<button
								type="button"
								class="inline-flex min-h-11 min-w-11 items-center justify-center text-muted hover:text-danger"
								aria-label="Remove {row.name.trim() || 'bill'}"
								onclick={() => bills.splice(i, 1)}>✕</button
							>
						</li>
					{/each}
				</ul>
			{/if}
			<button type="button" class="btn-secondary" onclick={() => addBill()}>+ Add another</button>
			<p class="mt-3 text-xs text-muted">
				Each one repeats every month; you can change that later under Bills. Skip this if you like.
			</p>
		</section>

		<details class="card">
			<summary class="cursor-pointer text-sm font-extrabold">
				Add what's in your accounts (optional)
			</summary>
			<p class="mt-2 mb-3 text-sm text-muted">
				Today's balances, if you'd like the plan to show where your money ends up. Left closed, you
				start with a Checking account at $0.
			</p>

			<div class="grid gap-3 sm:grid-cols-2">
				<div>
					<label class="label" for="w-checking-name">Checking account name</label>
					<input
						class="input"
						id="w-checking-name"
						name="checkingName"
						value="Checking"
						autocomplete="off"
					/>
				</div>
				<div>
					<label class="label" for="w-checking-balance">Checking balance</label>
					<input
						class="input"
						id="w-checking-balance"
						name="checkingBalance"
						inputmode="decimal"
						placeholder="0.00"
					/>
				</div>
			</div>

			<h3 class="mt-5 mb-2 text-sm font-bold">Savings</h3>
			<input type="hidden" name="savings" value={JSON.stringify(savings)} />
			<div class="space-y-3">
				{#each savings as row, i (i)}
					<div class="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_9rem]">
						<div class="col-span-2 sm:col-span-1">
							<label class="label" for="w-savings-name-{i}">Savings account name</label>
							<input
								class="input"
								id="w-savings-name-{i}"
								bind:value={row.name}
								placeholder="e.g. Emergency fund"
								autocomplete="off"
							/>
						</div>
						<div class="col-span-2 flex items-end gap-2 sm:col-span-1">
							<div class="min-w-0 flex-1">
								<label class="label" for="w-savings-balance-{i}">Savings balance</label>
								<input
									class="input"
									id="w-savings-balance-{i}"
									bind:value={row.balance}
									inputmode="decimal"
									placeholder="0.00"
								/>
							</div>
							<button
								type="button"
								class="inline-flex min-h-11 min-w-11 items-center justify-center text-muted hover:text-danger"
								aria-label="Remove savings account"
								onclick={() => savings.splice(i, 1)}>✕</button
							>
						</div>
					</div>
				{/each}
			</div>
			<button type="button" class="btn-secondary mt-2" onclick={addSavings}
				>+ Add savings account</button
			>

			<h3 class="mt-5 mb-2 text-sm font-bold">Debts</h3>
			<input type="hidden" name="debts" value={JSON.stringify(debts)} />
			<div class="space-y-3">
				{#each debts as row, i (i)}
					<div class="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_9rem_8rem_auto]">
						<div class="col-span-2 sm:col-span-1">
							<label class="label" for="w-debt-name-{i}">Debt name</label>
							<input
								class="input"
								id="w-debt-name-{i}"
								bind:value={row.name}
								placeholder="e.g. Visa"
								autocomplete="off"
							/>
						</div>
						<div>
							<label class="label" for="w-debt-type-{i}">Debt type</label>
							<select class="input" id="w-debt-type-{i}" bind:value={row.type}>
								<option value="credit">Credit card</option>
								<option value="loan">Loan</option>
							</select>
						</div>
						<div class="flex items-end gap-2 sm:contents">
							<div class="min-w-0 flex-1">
								<label class="label" for="w-debt-owed-{i}">Amount owed</label>
								<input
									class="input"
									id="w-debt-owed-{i}"
									bind:value={row.owed}
									inputmode="decimal"
									placeholder="0.00"
								/>
							</div>
							<button
								type="button"
								class="inline-flex min-h-11 min-w-11 items-center justify-center text-muted hover:text-danger"
								aria-label="Remove debt"
								onclick={() => debts.splice(i, 1)}>✕</button
							>
						</div>
					</div>
				{/each}
			</div>
			<button type="button" class="btn-secondary mt-2" onclick={addDebt}>+ Add debt</button>
		</details>

		<!-- Next to the button, so a refused setup says why where the person just tapped. -->
		{#if sendError}
			<p class="error" role="alert">{sendError}</p>
		{:else if form?.error}
			<p class="error" role="alert">{form.error}</p>
		{/if}
		<button class="btn w-full" disabled={busy}>Finish setup</button>
	</form>

	<p class="mt-6 text-center text-sm md:hidden"><a class="link" href="/settings">Settings</a></p>
</div>
