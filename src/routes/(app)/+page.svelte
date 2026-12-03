<script lang="ts">
	import AddLinePicker from '$lib/components/AddLinePicker.svelte';
	import PaycheckPlan from '$lib/components/PaycheckPlan.svelte';
	import PlanSheet from '$lib/components/PlanSheet.svelte';
	import ProjectedBalances from '$lib/components/ProjectedBalances.svelte';
	import { formatMoney } from '$lib/money';
	import { dayLabelFor } from '$lib/planner/describe';

	let { data, form } = $props();

	const day = (d: string) => dayLabelFor(d, data.today);
	const dueDay = (d: string) => (d === data.today ? 'today' : day(d));
	const asked = $derived(data.lead.kind === 'draft' && !data.lead.offered);
	/** A new sheet (another payday, or the draft that just became a plan) starts fresh. */
	const sheetKey = $derived(
		data.lead.kind === 'plan'
			? `plan:${data.lead.paycheck.id}`
			: `draft:${data.lead.draft.date}:${data.lead.draft.nextDate}`
	);
	const bills = (n: number) => (n === 1 ? '1 bill' : `${n} bills`);
</script>

<div data-testid="home">
	{#if !data.schedule}
		<section class="card mb-4 border-accent-tint bg-tonal">
			<h2 class="mb-1 text-sm font-extrabold">Set up your pay schedule</h2>
			<p class="mb-3 text-sm text-muted">
				Tell us how often you're paid so we can predict your next payday and the bills due before
				it.
			</p>
			<a class="btn" href="/settings/pay">Set up pay schedule</a>
		</section>
	{/if}

	{#key sheetKey}
		<PlanSheet
			lead={data.lead}
			today={data.today}
			hasAnyBills={data.hasAnyBills}
			hasSchedule={!!data.schedule}
			back={asked ? { href: '/', label: '‹ Back' } : null}
			{form}
		>
			{#if data.lead.kind === 'plan'}
				{@const p = data.lead.paycheck}
				<PaycheckPlan paycheck={p} today={data.today} />
				<AddLinePicker
					paycheckId={p.id}
					depositAccountId={p.accountId}
					accounts={data.lineAccounts}
					groups={data.groups}
					billsDue={p.billsDue}
				/>
			{/if}
			{#snippet aside()}
				{#if data.lead.kind === 'plan'}
					{@const p = data.lead.paycheck}
					<ProjectedBalances
						projected={p.projected}
						depositAccountName={p.accountName}
						spendingMoneyMinor={p.spendingMoneyMinor}
					/>
				{/if}
				{#if data.others.length || data.hasPlans}
					<section class="card" aria-labelledby="other-paychecks">
						<div class="flex items-baseline justify-between gap-2">
							<h2 id="other-paychecks" class="text-sm font-extrabold">Other paychecks</h2>
							<a class="link text-xs" href="/paychecks">All paychecks</a>
						</div>
						{#if data.others.length}
							<ul class="mt-1 divide-y divide-hairline text-sm">
								{#each data.others as o (o.kind === 'plan' ? o.id : o.date)}
									<li class="py-2.5">
										{#if o.kind === 'plan'}
											<a class="flex items-center gap-2 hover:underline" href="/paychecks/{o.id}">
												<span class="min-w-0 grow">
													<span class="font-bold">{day(o.date)} paycheck</span>
													·
													<span class={o.leftMinor < 0 ? 'font-semibold text-danger' : 'text-muted'}
														>{o.leftMinor < 0
															? `Over by ${formatMoney(-o.leftMinor)}`
															: `${formatMoney(o.leftMinor)} left to spend`}</span
													>
												</span>
												<span aria-hidden="true" class="text-muted">›</span>
											</a>
											{#if o.dueBeforePayday.length}
												<p
													class="mt-1.5 rounded-control bg-warning-tint px-2.5 py-1.5 text-xs text-warning-ink"
												>
													Also due before this paycheck arrives and not in any plan:
													{#each o.dueBeforePayday as g, i (`${g.billId}|${g.dueDate}`)}<a
															class="font-bold underline"
															href="/bills/{g.billId}">{g.name}</a
														>&nbsp;· {dueDay(g.dueDate)} · {formatMoney(g.amountMinor)}{i <
														o.dueBeforePayday.length - 1
															? '; '
															: ''}{/each}
												</p>
											{/if}
										{:else}
											<a
												class="flex items-center gap-2 hover:underline"
												href="/?{new URLSearchParams({ plan: o.date, next: o.nextDate })}"
											>
												<span class="min-w-0 grow">
													<span class="font-bold"
														>{o.late
															? `Paid ${day(o.date)}, not planned`
															: `Next payday ${day(o.date)}`}</span
													>
													{#if o.amountMinor !== null}· {formatMoney(o.amountMinor)}{/if}
													·
													<span class="text-muted"
														>{o.billCount
															? `${bills(o.billCount)} due, ${formatMoney(o.billTotalMinor)}`
															: 'nothing due'}</span
													>
													· <span class="font-bold text-accent">Plan it</span>
												</span>
												<span aria-hidden="true" class="text-muted">›</span>
											</a>
										{/if}
									</li>
								{/each}
							</ul>
						{/if}
					</section>
				{/if}
			{/snippet}
		</PlanSheet>
	{/key}
</div>
