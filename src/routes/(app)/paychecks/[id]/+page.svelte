<script lang="ts">
	import PlanSheet from '$lib/components/PlanSheet.svelte';
	import ProjectedBalances from '$lib/components/ProjectedBalances.svelte';

	let { data, form } = $props();

	const p = $derived(data.paycheck);
</script>

{#key p.id}
	<PlanSheet
		lead={{ kind: 'plan', paycheck: p, dueBeforePayday: data.dueBeforePayday }}
		today={data.today}
		hasAnyBills={data.hasAnyBills}
		accounts={data.accounts}
		groups={data.groups}
		defaultAccountId={data.defaultAccountId}
		back={{ href: '/paychecks', label: '← All paychecks' }}
		{form}
	>
		{#snippet aside()}
			<ProjectedBalances projected={p.projected} />
		{/snippet}
	</PlanSheet>
{/key}
