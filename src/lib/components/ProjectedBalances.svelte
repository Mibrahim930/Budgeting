<script lang="ts">
	import { formatMoney } from '$lib/money';
	import type { ProjectedBalance } from '$lib/server/repo/paychecks';
	import Money from './Money.svelte';

	// "After this plan" (spec 4.2 item 8): a closed line naming the first two balances once the plan
	// is carried out; it opens on the Now / After table. Nothing at all while every balance is $0.
	let {
		projected
	}: {
		/** Deposit account first, then accounts the plan touches, then the rest (server order). */
		projected: ProjectedBalance[];
	} = $props();

	const shown = $derived(projected.some((a) => a.before !== 0));
	const preview = $derived(
		projected
			.slice(0, 2)
			.map((a) => `${a.name} ${formatMoney(a.after)}`)
			.join(' · ')
	);
</script>

{#if shown}
	<details class="panel">
		<summary class="cursor-pointer text-sm">
			<span class="font-extrabold">After this plan</span>
			<span class="mt-0.5 block text-xs text-muted">{preview}</span>
		</summary>
		<p class="mt-3 mb-2 text-[11px] text-muted">Once everything still planned is done.</p>
		<table class="w-full text-[13px]">
			<thead>
				<tr class="text-left text-[11px] text-muted">
					<th class="py-1 font-bold">Account</th>
					<th class="py-1 text-right font-bold">Now</th>
					<th class="py-1 text-right font-bold">After</th>
				</tr>
			</thead>
			<tbody>
				{#each projected as a (a.accountId)}
					<tr>
						<th scope="row" class="py-1.5 pr-2 text-left font-semibold break-words">{a.name}</th>
						<td class="py-1.5 pl-2 text-right whitespace-nowrap text-muted">
							<Money cents={a.before} />
						</td>
						<td
							class="py-1.5 pl-2 text-right font-extrabold whitespace-nowrap"
							data-testid="projected-{a.accountId}"
						>
							<Money cents={a.after} colored />
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</details>
{/if}
