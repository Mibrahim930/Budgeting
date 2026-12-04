export type NavLink = { href: string; label: string };

/**
 * How well `href` matches `path`: the longer the better, -1 for no match. A link matches its own
 * page and the pages under it. "Plan" (`/`) is home and every plan page (`/paychecks/<id>`), and
 * there it beats "All paychecks"; the list itself (`/paychecks`) belongs to "All paychecks" when
 * that link is offered, else to "Plan".
 */
function score(href: string, path: string): number {
	if (href === '/') {
		if (path === '/') return 1;
		if (path.startsWith('/paychecks/')) return Number.MAX_SAFE_INTEGER;
		return path === '/paychecks' ? 0 : -1;
	}
	return path === href || path.startsWith(`${href}/`) ? href.length : -1;
}

/**
 * The one link among `links` to highlight on `path`: the longest match, so `/settings/pay` lights
 * "Pay schedule" and not also "Settings" when both are offered. Null when none matches.
 */
export function activeHref(links: { href: string }[], path: string): string | null {
	let best: string | null = null;
	let bestScore = -1;
	for (const { href } of links) {
		const s = score(href, path);
		if (s > bestScore) {
			best = href;
			bestScore = s;
		}
	}
	return best;
}
