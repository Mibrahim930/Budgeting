import { applyAction } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import type { ActionResult } from '@sveltejs/kit';

/**
 * Why a save on the sheet did not happen: the server's refusal, or a generic line when the request
 * itself failed (a dropped connection, a server error). Null when it saved. Either way the sheet
 * stays as it is; nothing is replaced by the error page.
 */
export function notSaved(result: ActionResult, fallback = 'Could not save'): string | null {
	if (result.type === 'failure') return String(result.data?.error ?? fallback);
	if (result.type === 'error') return `${fallback}. Check your connection and try again.`;
	return null;
}

/**
 * Take the server's data after a save on the sheet. Unlike enhance's `update()`, this does not go
 * through `applyAction`, whose focus reset after a success would blur the field the person has
 * moved on to (closing the phone keyboard and dropping what they type there).
 */
export async function refresh(result: ActionResult): Promise<void> {
	if (result.type === 'redirect') return applyAction(result);
	await invalidateAll();
}

/**
 * Scroll just enough that `bottom` clears the phone tab bar, without pushing `top` under the
 * pinned summary bar. Does nothing when `bottom` is already in view (or on desktop, where the tab
 * bar is hidden and the viewport's bottom is the floor).
 */
export function revealAboveTabBar(top: Element, bottom: Element, gap = 8): void {
	const tabs = document.querySelector('nav[aria-label="Main"]')?.getBoundingClientRect();
	const floor = tabs && tabs.height > 0 ? tabs.top : window.innerHeight;
	const need = bottom.getBoundingClientRect().bottom + gap - floor;
	if (need <= 0) return;
	// Where the pinned bar's bottom ends up once it is stuck (its sticky `top` plus its height).
	const pinned = document.querySelector<HTMLElement>('[data-testid="summary-bar"]');
	const ceiling = pinned
		? (parseFloat(getComputedStyle(pinned).top) || 0) + pinned.getBoundingClientRect().height
		: 0;
	const room = top.getBoundingClientRect().top - gap - ceiling;
	const by = Math.min(need, room);
	if (by > 0) window.scrollBy({ top: by, behavior: 'instant' });
}

/**
 * Bring `el` fully into view below whatever is pinned at the top (the summary bar on the sheet,
 * the header on desktop) and above the phone tab bar. Does nothing when it is already in view.
 */
export function revealBelowPinned(el: Element, gap = 8): void {
	const tabs = document.querySelector('nav[aria-label="Main"]')?.getBoundingClientRect();
	const floor = tabs && tabs.height > 0 ? tabs.top : window.innerHeight;
	const pinned = document.querySelector<HTMLElement>('[data-testid="summary-bar"]');
	const header = document.querySelector('[data-app-header]')?.getBoundingClientRect();
	const ceiling = Math.max(
		pinned
			? (parseFloat(getComputedStyle(pinned).top) || 0) + pinned.getBoundingClientRect().height
			: 0,
		header && header.height > 0 ? header.bottom : 0
	);
	const r = el.getBoundingClientRect();
	if (r.top >= ceiling + gap && r.bottom <= floor - gap) return;
	window.scrollBy({ top: r.top - ceiling - gap, behavior: 'instant' });
}
