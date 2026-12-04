<script lang="ts">
	import { afterNavigate } from '$app/navigation';

	type Link = { href: string; label: string };
	/** A run of links in the "More" list, with an optional small heading above it. */
	type Group = { heading?: string; links: Link[] };
	let {
		tabs,
		more,
		isActive
	}: { tabs: Link[]; more: Group[]; isActive: (href: string) => boolean } = $props();

	let moreOpen = $state(false);
	let moreEl = $state<HTMLElement>();
	const moreActive = $derived(more.some((g) => g.links.some((l) => isActive(l.href))));

	afterNavigate(() => {
		moreOpen = false;
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') moreOpen = false;
	}}
	onclick={(e) => {
		if (moreOpen && !moreEl?.contains(e.target as Node)) moreOpen = false;
	}}
/>

<div
	class="fixed inset-x-0 bottom-0 z-20 px-4 pb-[max(env(safe-area-inset-bottom),12px)] md:hidden"
>
	<nav
		aria-label="Main"
		class="mx-auto grid max-w-md grid-cols-4 gap-1 rounded-row border border-hairline bg-surface p-1.5 text-xs font-extrabold shadow-soft"
	>
		{#each tabs as tab (tab.href)}
			{@const active = isActive(tab.href)}
			<a
				href={tab.href}
				class="flex min-h-11 items-center justify-center rounded-[13px] {active
					? 'bg-accent text-white'
					: 'text-muted hover:text-ink'}"
				aria-current={active ? 'page' : undefined}>{tab.label}</a
			>
		{/each}
		<details bind:open={moreOpen} bind:this={moreEl} class="relative">
			<summary
				class="flex min-h-11 cursor-pointer list-none items-center justify-center rounded-[13px] [&::-webkit-details-marker]:hidden {moreActive ||
				moreOpen
					? 'bg-accent text-white'
					: 'text-muted hover:text-ink'}">More</summary
			>
			<div
				class="absolute right-0 bottom-full mb-2 max-h-[calc(100dvh-7rem)] w-56 overflow-y-auto rounded-card border border-hairline bg-surface p-2 text-sm shadow-soft"
			>
				{#each more as group, i (group.heading ?? i)}
					{#if group.heading}
						<p
							class="mt-1 border-t border-hairline px-3 pt-2.5 pb-1 text-[11px] font-extrabold tracking-wider text-muted uppercase"
						>
							{group.heading}
						</p>
					{/if}
					<ul>
						{#each group.links as link (link.href)}
							{@const active = isActive(link.href)}
							<li>
								<a
									href={link.href}
									class="flex min-h-11 items-center rounded-control px-3 {active
										? 'bg-tonal font-extrabold text-accent'
										: 'font-bold text-ink hover:bg-ground'}"
									aria-current={active ? 'page' : undefined}>{link.label}</a
								>
							</li>
						{/each}
					</ul>
				{/each}
			</div>
		</details>
	</nav>
</div>
