<script lang="ts">
	import BillAddedStatus from '$lib/components/BillAddedStatus.svelte';
	import Money from '$lib/components/Money.svelte';
	import QuickBillForm from '$lib/components/QuickBillForm.svelte';
	import { dayLabelFor, describeBill } from '$lib/planner/describe';

	let { data, form } = $props();
	let showForm = $state(false);

	const sections = $derived([
		{ title: 'Active', items: data.bills.filter((b) => !b.ended) },
		{ title: 'Ended', items: data.bills.filter((b) => b.ended) }
	]);
</script>

<div class="mb-4">
	<h1 class="display">Bills &amp; subscriptions</h1>
	<p class="text-sm text-muted">
		What charges you regularly, and when.
		<a href="/calendar" class="link">Calendar</a>
	</p>
	<button
		class="btn mt-3 w-full sm:w-auto"
		aria-expanded={showForm || !!form?.error}
		onclick={() => (showForm = !(showForm || !!form?.error))}
	>
		Add a bill or subscription
	</button>
</div>

{#if form?.billAdded}
	<BillAddedStatus
		class="mb-4 rounded-control bg-good-tint px-3 py-2 text-good"
		added={form.billAdded}
		today={data.today}
	/>
{/if}

{#if showForm || form?.error}
	<div class="mb-4">
		<QuickBillForm
			accounts={data.accounts}
			groups={data.groups}
			defaultAccountId={data.defaultAccountId}
			action="?/create"
			today={data.today}
			error={form?.error}
			suggest={data.bills.length === 0}
			autofocus
		/>
	</div>
{/if}

{#each sections as section (section.title)}
	{#if section.items.length}
		<h2 class="mt-6 mb-2 text-xs font-extrabold text-muted">
			{section.title}
		</h2>
		<ul
			class="divide-y divide-hairline overflow-hidden rounded-card border border-hairline bg-surface"
			aria-label="{section.title} bills"
		>
			{#each section.items as b (b.id)}
				<li>
					<a href="/bills/{b.id}" class="block px-4 py-3 hover:bg-ground">
						<span class="flex items-baseline justify-between gap-2">
							<span class="truncate font-bold">{b.name}</span>
							<span class="font-bold"><Money cents={b.amountMinor} /></span>
						</span>
						<span class="block text-sm text-muted">{describeBill(b)}</span>
						<span class="block text-xs text-muted">
							{[
								`Paid from ${b.accountName}`,
								b.categoryName,
								b.payToAccountName && `Pays off ${b.payToAccountName}`
							]
								.filter(Boolean)
								.join(' · ')}
						</span>
						<span class="mt-0.5 block text-xs {b.ended ? 'text-muted' : 'text-accent'}">
							{b.nextDue ? `Next due ${dayLabelFor(b.nextDue, data.today)}` : 'Ended'}
						</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}
{/each}

{#if data.bills.length === 0}
	<p class="card mt-4 text-sm text-muted">
		Add the things that charge you regularly: rent, phone, gym, subscriptions, card payments. Before
		each payday you'll see the ones that come out before the next one.
	</p>
{/if}
