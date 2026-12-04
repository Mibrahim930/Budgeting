<script lang="ts">
	import { enhance } from '$app/forms';
	import CategorySelect from '$lib/components/CategorySelect.svelte';
	import { centsToInput } from '$lib/money';
	import { dayLabelFor } from '$lib/planner/describe';

	let { data, form } = $props();

	const s = $derived(data.schedule);

	// Seeded once from the saved schedule; later reloads don't reset what the user picked.
	function seed() {
		return {
			frequency: data.schedule?.frequency ?? 'biweekly',
			incomeCategoryId: data.schedule
				? (data.schedule.incomeCategoryId ?? '')
				: (data.defaultIncomeCategoryId ?? '')
		};
	}
	const initial = seed();
	let frequency = $state(initial.frequency);
	let incomeCategoryId = $state(initial.incomeCategoryId);

	const day = (d: string) => dayLabelFor(d, data.today);
</script>

<a href="/settings" class="link text-sm">← Settings</a>
<h1 class="mb-1 display">Pay schedule</h1>
<p class="mb-4 text-sm text-muted">
	Used to work out your next payday, start each plan with your usual amount, and find the bills due
	before the next payday. You can change the amount and dates on any paycheck.
</p>

{#if form?.planMoved}
	<p class="mb-4 rounded-control bg-good-tint px-3 py-2 text-sm text-good" role="status">
		Plan moved. It now runs from {day(form.planMoved.date)} to {day(form.planMoved.nextDate)}.
	</p>
{/if}
{#if data.moves.length}
	<!-- After a schedule change: a plan whose dates no longer match would hide a real payday. -->
	<ul class="mb-4 space-y-2" aria-label="Plans that don't match this schedule">
		{#each data.moves as m (m.id)}
			<li class="rounded-control bg-warning-tint px-3 py-2 text-sm text-warning-ink">
				<form
					method="POST"
					action="?/movePlan"
					class="flex flex-wrap items-center gap-x-3 gap-y-2"
					use:enhance={() =>
						async ({ update }) =>
							update({ reset: false })}
				>
					<input type="hidden" name="paycheckId" value={m.id} />
					<input type="hidden" name="date" value={m.newDate} />
					<input type="hidden" name="nextDate" value={m.newNextDate} />
					<p class="min-w-0 grow">
						Your {day(m.date)} plan still runs to {day(m.windowEnd)}. Move it to {day(m.newDate)}
						to {day(m.newNextDate)}?
					</p>
					<button class="btn-secondary btn-sm shrink-0">Move it</button>
				</form>
			</li>
		{/each}
	</ul>
{/if}

<form
	method="POST"
	action="?/save"
	use:enhance={() =>
		async ({ update }) =>
			update({ reset: false })}
>
	<section class="card grid gap-3 sm:grid-cols-2">
		{#if form?.error}<p class="error sm:col-span-2" role="alert">{form.error}</p>{/if}
		{#if form?.saved}
			<p
				class="rounded-control bg-good-tint px-3 py-2 text-sm text-good sm:col-span-2"
				role="status"
			>
				Pay schedule saved.
			</p>
		{/if}
		<div>
			<label class="label" for="p-frequency">Pay frequency</label>
			<select class="input" id="p-frequency" name="frequency" bind:value={frequency}>
				<option value="weekly">Every week</option>
				<option value="biweekly">Every 2 weeks</option>
				<option value="semimonthly">Twice a month</option>
				<option value="monthly">Once a month</option>
			</select>
		</div>
		<div>
			<label class="label" for="p-amount">Take-home pay</label>
			<input
				class="input"
				id="p-amount"
				name="amount"
				inputmode="decimal"
				placeholder="0.00"
				value={s ? centsToInput(s.amountMinor) : ''}
				required
			/>
		</div>
		<div>
			<label class="label" for="p-anchor">
				{frequency === 'semimonthly' ? 'A recent or upcoming payday' : 'Next payday'}
			</label>
			<input
				class="input"
				id="p-anchor"
				name="anchorDate"
				type="date"
				value={s?.anchorDate ?? data.today}
				required
			/>
		</div>
		{#if frequency === 'semimonthly'}
			<div class="grid grid-cols-2 gap-3">
				<div>
					<label class="label" for="p-semi1">First payday</label>
					<input
						class="input"
						id="p-semi1"
						name="semiDay1"
						type="number"
						min="1"
						max="31"
						value={s?.semiDay1 ?? 1}
					/>
				</div>
				<div>
					<label class="label" for="p-semi2">Second payday</label>
					<input
						class="input"
						id="p-semi2"
						name="semiDay2"
						type="number"
						min="1"
						max="31"
						value={s?.semiDay2 ?? 15}
					/>
				</div>
			</div>
		{/if}
		<div>
			<label class="label" for="p-deposit">Paid into</label>
			<select
				class="input"
				id="p-deposit"
				name="depositAccountId"
				value={s ? (s.depositAccountId ?? '') : (data.depositAccounts[0]?.id ?? '')}
			>
				<option value="">Your first checking account</option>
				{#each data.depositAccounts as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
			</select>
		</div>
		<div>
			<label class="label" for="p-category">Income category</label>
			<CategorySelect
				groups={data.incomeGroups}
				id="p-category"
				name="incomeCategoryId"
				bind:value={incomeCategoryId}
			/>
		</div>
		<div class="sm:col-span-2 sm:text-right">
			<button class="btn w-full sm:w-auto">Save pay schedule</button>
		</div>
	</section>
</form>
