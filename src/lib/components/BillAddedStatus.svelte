<script lang="ts">
	import { describeBillAdded, type BillAddedText } from '$lib/planner/describe';

	let {
		added,
		today,
		draft = null,
		class: className = ''
	}: {
		added: BillAddedText;
		today: string;
		/** The window of the not-yet-planned paycheck on screen, if any. */
		draft?: { date: string; nextDate: string } | null;
		class?: string;
	} = $props();
</script>

<p class="text-sm font-semibold {className}" role="status">
	{describeBillAdded(added, today, draft)}
	{#if added.plans.length === 0 && added.checkedOff}
		<a class="font-extrabold underline" href="/paychecks/{added.checkedOff.paycheckId}"
			>Open that plan</a
		>
	{/if}
</p>
