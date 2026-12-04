<script lang="ts">
	import { billAddedLink, describeBillAdded, type BillAddedText } from '$lib/planner/describe';

	let {
		added,
		today,
		draft = null,
		planOnScreen = null,
		class: className = ''
	}: {
		added: BillAddedText;
		today: string;
		/** The window of the not-yet-planned paycheck on screen, if any. */
		draft?: { date: string; nextDate: string } | null;
		/** The saved plan on screen, if any: no link to the page the person is already on. */
		planOnScreen?: string | null;
		class?: string;
	} = $props();

	const link = $derived(billAddedLink(added, planOnScreen));
</script>

<p class="text-sm font-semibold {className}" role="status">
	{describeBillAdded(added, today, draft, planOnScreen)}
	{#if link}
		<a class="font-extrabold underline" href={link.href}>{link.label}</a>
	{/if}
</p>
