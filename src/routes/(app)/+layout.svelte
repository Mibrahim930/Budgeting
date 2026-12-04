<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import TabBar from '$lib/components/TabBar.svelte';
	import { activeHref, type NavLink } from '$lib/nav';

	let { data, children } = $props();

	const isAdmin = $derived(data.user.role === 'admin');
	const invites = $derived<NavLink[]>(
		isAdmin ? [{ href: '/admin/invites', label: 'Invites' }] : []
	);

	/** The ledger pages: kept and reachable, but out of the way (spec section 3). */
	const advanced: NavLink[] = [
		{ href: '/transactions', label: 'Transactions' },
		{ href: '/import', label: 'Import' },
		{ href: '/rules', label: 'Rules' },
		{ href: '/reports', label: 'Reports' },
		{ href: '/categories', label: 'Categories' }
	];

	/** The phone tab bar: three tabs, then "More". */
	const tabs: NavLink[] = [
		{ href: '/', label: 'Plan' },
		{ href: '/bills', label: 'Bills' },
		{ href: '/calendar', label: 'Calendar' }
	];
	const more = $derived([
		{
			links: [
				{ href: '/paychecks', label: 'All paychecks' },
				{ href: '/accounts', label: 'Balances' },
				{ href: '/settings/pay', label: 'Pay schedule' },
				{ href: '/settings', label: 'Settings' },
				...invites
			]
		},
		{ heading: 'Advanced', links: advanced }
	]);
	const phoneActive = $derived(
		activeHref([...tabs, ...more.flatMap((g) => g.links)], page.url.pathname)
	);

	/** The desktop header: plain links, then the Advanced pages under "More". */
	const header = $derived<NavLink[]>([
		...tabs,
		{ href: '/accounts', label: 'Balances' },
		{ href: '/settings', label: 'Settings' },
		...invites
	]);
	const headerActive = $derived(activeHref([...header, ...advanced], page.url.pathname));
	const advancedActive = $derived(advanced.some((l) => l.href === headerActive));

	let headerMoreOpen = $state(false);
	let headerMore = $state<HTMLElement>();
	afterNavigate(() => {
		headerMoreOpen = false;
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') headerMoreOpen = false;
	}}
	onclick={(e) => {
		if (headerMoreOpen && !headerMore?.contains(e.target as Node)) headerMoreOpen = false;
	}}
/>

<header
	data-app-header
	class="sticky top-0 z-10 hidden border-b border-hairline bg-surface/90 backdrop-blur md:block"
>
	<div class="mx-auto flex max-w-5xl items-center gap-x-4 px-4">
		<a href="/" class="flex shrink-0 items-center gap-2 py-3 font-extrabold">
			<img src="/icon.svg" alt="" class="h-7 w-7" />
			<span>Budgeting</span>
		</a>
		<nav class="flex min-w-0 flex-nowrap items-center gap-x-1 py-2 text-sm">
			{#each header as link (link.href)}
				{@const active = link.href === headerActive}
				<a
					href={link.href}
					class="rounded-full px-3 py-1.5 whitespace-nowrap {active
						? 'bg-tonal font-bold text-accent'
						: 'font-medium text-muted hover:text-ink'}"
					aria-current={active ? 'page' : undefined}>{link.label}</a
				>
			{/each}
			<details class="relative" bind:open={headerMoreOpen} bind:this={headerMore}>
				<summary
					class="flex cursor-pointer list-none items-center gap-1 rounded-full px-3 py-1.5 whitespace-nowrap [&::-webkit-details-marker]:hidden {advancedActive
						? 'bg-tonal font-bold text-accent'
						: 'font-medium text-muted hover:text-ink'}"
				>
					More <span aria-hidden="true" class="text-[10px]">▾</span>
				</summary>
				<ul
					class="absolute right-0 top-full mt-2 w-52 rounded-card border border-hairline bg-surface p-2 shadow-soft"
				>
					<li class="px-3 pt-1 pb-1 text-[11px] font-extrabold tracking-wider text-muted uppercase">
						Advanced
					</li>
					{#each advanced as link (link.href)}
						{@const active = link.href === headerActive}
						<li>
							<a
								href={link.href}
								class="flex min-h-10 items-center rounded-control px-3 {active
									? 'bg-tonal font-extrabold text-accent'
									: 'font-bold text-ink hover:bg-ground'}"
								aria-current={active ? 'page' : undefined}>{link.label}</a
							>
						</li>
					{/each}
				</ul>
			</details>
		</nav>
	</div>
</header>

<main
	class="mx-auto max-w-5xl px-4 pt-5 md:pb-8 {page.url.pathname === '/welcome' ? 'pb-8' : 'pb-28'}"
>
	{@render children()}
</main>

<!-- Setup is one page with its own way out (Settings at its foot); the tabs wait until it's done. -->
{#if page.url.pathname !== '/welcome'}
	<TabBar {tabs} {more} isActive={(href) => href === phoneActive} />
{/if}
