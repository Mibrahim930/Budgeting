<script lang="ts">
	import PaycheckList from '$lib/components/PaycheckList.svelte';

	let { data } = $props();
</script>

<div class="mb-4 flex flex-wrap items-end justify-between gap-2">
	<h1 class="display">All paychecks</h1>
	<a class="btn-secondary btn-sm" href="/paychecks/new">Plan another paycheck</a>
</div>

<PaycheckList paychecks={data.paychecks} />
