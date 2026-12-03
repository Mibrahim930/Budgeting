<script lang="ts">
	import { enhance } from '$app/forms';
	import BillForm from '$lib/components/BillForm.svelte';
	import { dateLabel, dayLabelFor, describeBill, describeBillSaved } from '$lib/planner/describe';

	let { data, form } = $props();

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

{#if data.ended}
	<p class="mb-4 rounded-control bg-tonal px-3 py-2 text-sm text-ink" role="status">
		This bill has ended{#if data.bill.endedAt}: its last due date was {dateLabel(
				data.bill.endedAt
			)}{/if}. It won't be suggested for new paychecks. Clear or move the last due date to start it
		again.
	</p>
{/if}
{#if form && 'saved' in form && form.touched}
	<p class="mb-4 rounded-control bg-good-tint px-3 py-2 text-sm text-good" role="status">
		{describeBillSaved(form.touched, data.today)}
	</p>
{:else if form && 'ended' in form}
	<p class="mb-4 rounded-control bg-good-tint px-3 py-2 text-sm text-good" role="status">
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

<div class="mt-4 flex flex-wrap gap-2">
	{#if !data.ended}
		<form method="POST" action="?/end" use:enhance={confirmStop}>
			<button class="btn-secondary">Stop this bill</button>
		</form>
	{/if}
	<form method="POST" action="?/delete" use:enhance={confirmDelete}>
		<button class="btn-danger">Delete bill</button>
	</form>
</div>
