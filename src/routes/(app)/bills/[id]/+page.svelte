<script lang="ts">
	import { enhance } from '$app/forms';
	import BillForm from '$lib/components/BillForm.svelte';
	import { dateLabel, dayLabelFor, describeBill, describeBillSaved } from '$lib/planner/describe';

	let { data, form } = $props();

	/**
	 * Its first due date here is still ahead: there is nothing to stop yet (delete it instead). It may
	 * have been paid for years before (the form asks for the next charge), so the page never says it
	 * "hasn't charged yet".
	 */
	const notStarted = $derived(data.today < data.bill.startDate);
	/** Stopped with today as its last due date: still due today, nothing to stop any more. */
	const stopsToday = $derived(
		!data.ended && !!data.bill.endedAt && data.bill.endedAt <= data.today
	);

	// After a save or a stop, bring what it said into view: the message sits above the form, and on a
	// phone Save is at the bottom of a long page.
	let messages = $state<HTMLElement>();
	$effect(() => {
		if (!form || !messages) return;
		const said = messages.querySelector('[role="status"], [role="alert"]') ?? messages;
		said.scrollIntoView({ block: 'nearest' });
	});

	// Asked inside enhance: its fetch ignores a submit event's preventDefault. Past paychecks keep
	// the bill either way (a stop or delete never changes a plan whose window has ended).
	const confirmStop = ({ cancel }: { cancel: () => void }) => {
		if (
			!confirm(
				`Stop ${data.bill.name} after today? It will be removed from plans you haven't checked off yet. Past paychecks keep it.`
			)
		)
			cancel();
	};
	const confirmDelete = ({ cancel }: { cancel: () => void }) => {
		if (
			!confirm(
				`Delete ${data.bill.name}? Its items will be removed from plans you haven't checked off yet. Past paychecks and items you already checked off keep it.`
			)
		)
			cancel();
	};
</script>

<a href="/bills" class="link text-sm">← Bills</a>
<h1 class="display">{data.bill.name}</h1>
<p class="mb-4 text-sm text-muted">
	{describeBill(data.bill)}{data.nextDue
		? ` · Next due ${dayLabelFor(data.nextDue, data.today)}`
		: ''}
</p>

<!-- Right after a stop, its green notice says it all; this one waits until the page is opened again. -->
{#if data.ended && !(form && 'ended' in form)}
	<p class="mb-4 rounded-control bg-tonal px-3 py-2 text-sm text-ink" role="status">
		This bill has ended{#if data.bill.endedAt}: its last due date was {dateLabel(
				data.bill.endedAt
			)}{/if}. It won't be suggested for new paychecks. Clear or move the last due date to start it
		again.
	</p>
{/if}
<div class="scroll-mt-20" bind:this={messages}>
	{#if form && 'saved' in form && form.touched}
		<p
			class="mb-4 scroll-mt-20 rounded-control bg-good-tint px-3 py-2 text-sm text-good"
			role="status"
		>
			{describeBillSaved(form.touched, data.today)}
		</p>
	{:else if form && 'ended' in form}
		<p
			class="mb-4 scroll-mt-20 rounded-control bg-good-tint px-3 py-2 text-sm text-good"
			role="status"
		>
			Bill stopped. Nothing is due after today.
		</p>
	{/if}

	<BillForm
		accounts={data.accounts}
		groups={data.groups}
		action="?/update"
		initial={data.bill}
		submitLabel="Save bill"
		error={form?.error}
	/>
</div>

{#if stopsToday && !(form && 'ended' in form)}
	<p class="mt-4 text-sm text-muted">Stops after today.</p>
{:else if !data.ended && notStarted}
	<p class="mt-4 text-sm text-muted">
		{data.bill.name}'s first due date here is {dayLabelFor(
			data.nextDue ?? data.bill.startDate,
			data.today
		)}, so there is nothing to stop yet. Delete it if you don't need it.
	</p>
{/if}
<div class="mt-4 flex flex-wrap gap-2">
	{#if !data.ended && !notStarted && !stopsToday}
		<form method="POST" action="?/end" use:enhance={confirmStop}>
			<button class="btn-secondary">Stop this bill</button>
		</form>
	{/if}
	<form method="POST" action="?/delete" use:enhance={confirmDelete}>
		<button class="btn-danger">Delete bill</button>
	</form>
</div>
