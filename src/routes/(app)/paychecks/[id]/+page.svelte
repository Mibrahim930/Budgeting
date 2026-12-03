<script lang="ts">
	import AddLinePicker from '$lib/components/AddLinePicker.svelte';
	import PaycheckPlan from '$lib/components/PaycheckPlan.svelte';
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
		back={{ href: '/paychecks', label: '← All paychecks' }}
		{form}
	>
		<PaycheckPlan paycheck={p} today={data.today} />
		<AddLinePicker
			paycheckId={p.id}
			depositAccountId={p.accountId}
			accounts={data.accounts}
			groups={data.groups}
			billsDue={p.billsDue}
		/>
		{#snippet aside()}
			<ProjectedBalances
				projected={p.projected}
				depositAccountName={p.accountName}
				spendingMoneyMinor={p.spendingMoneyMinor}
			/>
		{/snippet}
	</PlanSheet>
{/key}
