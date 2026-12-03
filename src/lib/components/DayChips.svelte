<script lang="ts">
	import { untrack } from 'svelte';
	import { addDays } from '$lib/month';
	import { dayChoices, dayLabelFor } from '$lib/planner/describe';

	// "When?": one chip per day of the paycheck (at most seven), then "Later…" with a date field for
	// the rest of the window (spec 4.2 item 6, amendment A9). Tapping the chosen chip clears it.
	let {
		value = $bindable(''),
		from,
		until,
		today,
		label,
		noDate = false,
		name = 'dueDate'
	}: {
		/** The chosen day (YYYY-MM-DD), '' for none. */
		value?: string;
		/** The payday. */
		from: string;
		/** The next payday (exclusive). */
		until: string;
		today: string;
		/** The group's name ("When? (optional)", "When?"). */
		label: string;
		/** Offer "No date" first (the item editor). */
		noDate?: boolean;
		/** The posted field. */
		name?: string;
	} = $props();

	const uid = $props.id();
	const choices = $derived(dayChoices(from, until));
	const onChip = $derived(choices.days.some((d) => d.date === value));
	let laterOpen = $state(false);
	/** A day beyond the chips (or outside this window) shows in the date field. */
	const showLater = $derived(laterOpen || (!!value && !onChip));
	/**
	 * The date field takes any day of this paycheck. A saved day outside it (the plan's dates moved
	 * since) is allowed too, decided once from the day it opened with, so the form can still be
	 * saved; whatever is picked later never switches the limits off.
	 */
	const opened = untrack(() => value);
	const min = $derived(opened && opened < from ? opened : from);
	const max = $derived(opened && opened >= until ? opened : addDays(until, -1));

	function pick(date: string) {
		value = value === date ? '' : date;
		laterOpen = false;
	}

	const chip =
		'inline-flex min-h-9 shrink-0 items-center rounded-full border px-3 text-xs font-bold whitespace-nowrap';
	const on = 'border-accent bg-accent text-white';
	const off = 'border-hairline bg-surface text-ink hover:border-accent';
</script>

<div role="group" aria-labelledby="when-{uid}">
	<p id="when-{uid}" class="label">{label}</p>
	<div class="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
		{#if noDate}
			<button
				type="button"
				class="{chip} {value === '' && !laterOpen ? on : off}"
				aria-pressed={value === '' && !laterOpen}
				onclick={() => {
					value = '';
					laterOpen = false;
				}}>No date</button
			>
		{/if}
		{#each choices.days as d (d.date)}
			<button
				type="button"
				class="{chip} {value === d.date ? on : off}"
				aria-pressed={value === d.date}
				title={dayLabelFor(d.date, today)}
				onclick={() => pick(d.date)}>{d.label}</button
			>
		{/each}
		{#if choices.later || (value && !onChip)}
			<button
				type="button"
				class="{chip} {showLater ? on : off}"
				aria-pressed={showLater}
				onclick={() => {
					if (showLater) {
						laterOpen = false;
						if (!onChip) value = '';
					} else laterOpen = true;
				}}>Later…</button
			>
		{/if}
	</div>
	{#if showLater}
		<input class="input mt-1.5" type="date" aria-label="Day" bind:value {min} {max} />
	{/if}
	<input type="hidden" {name} {value} />
</div>
