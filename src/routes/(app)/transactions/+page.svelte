<script lang="ts">
	import CategorySelect from '$lib/components/CategorySelect.svelte';
	import TransactionForm from '$lib/components/TransactionForm.svelte';
	import TransactionList from '$lib/components/TransactionList.svelte';

	let { data, form } = $props();
	let adding = $state(false);
	const f = $derived(data.filter);
</script>

{#if data.uncategorized.count}
	<a
		href="/transactions?uncategorized=1"
		class="mb-4 block rounded-card bg-warning-tint px-4 py-3 text-sm font-semibold text-warning-ink hover:opacity-90"
	>
		{data.uncategorized.count}
		{data.uncategorized.count === 1 ? 'transaction needs' : 'transactions need'} a category →
	</a>
{/if}

<div class="mb-4 flex items-center justify-between">
	<h1 class="display">Transactions</h1>
	<button class="btn" onclick={() => (adding = !adding)} disabled={!data.accountOptions.length}>
		Add transaction
	</button>
</div>

{#if !data.accountOptions.length}
	<p class="card mb-4 text-sm">
		Create an <a class="link" href="/accounts">account</a> first.
	</p>
{/if}

{#if adding}
	<div class="card mb-4">
		<TransactionForm
			action="?/addTxn"
			accounts={data.accountOptions}
			groups={data.groups}
			payees={data.payees}
			submitLabel="Add"
			error={form && 'error' in form ? form.error : undefined}
		/>
	</div>
{/if}

<form method="GET" class="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
	<input class="input col-span-2" name="q" placeholder="Search" value={f.search ?? ''} />
	<select class="input" name="account" value={f.accountId ?? ''}>
		<option value="">All accounts</option>
		{#each data.accountOptions as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
	</select>
	<CategorySelect
		groups={data.groups}
		name="category"
		value={f.categoryId ?? ''}
		placeholder="All categories"
	/>
	<input class="input" type="month" name="month" value={f.month ?? ''} aria-label="Month" />
	<label class="col-span-2 flex items-center gap-2 text-sm sm:col-span-4">
		<input
			type="checkbox"
			class="h-5 w-5 accent-accent"
			name="uncategorized"
			value="1"
			checked={f.uncategorized}
		/>
		Only uncategorized
	</label>
	<button class="btn-secondary">Filter</button>
</form>

<TransactionList items={data.transactions} />
