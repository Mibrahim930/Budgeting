export interface CategoryOption {
	id: string;
	name: string;
}

export interface CategoryGroupOption {
	id: string;
	name: string;
	categories: CategoryOption[];
}

export interface AccountOption {
	id: string;
	name: string;
	onBudget: boolean;
}

export interface TxnFormValue {
	id?: string;
	accountId: string;
	date: string;
	amountMinor: number;
	payeeName: string | null;
	memo: string | null;
	cleared: boolean;
	categoryId: string | null;
	transferAccountId: string | null;
	splits: { amountMinor: number; categoryId: string | null; memo: string | null }[];
}

export type { GapBill, HomeLead, OtherRow } from '$lib/server/repo/home';

/** What is typed in a saved plan's amount fields, owned by the sheet so its totals stay live. */
export interface RowDrafts {
	/** The amount as typed, else the saved one ("100.00"). */
	text: (line: { id: string; amountMinor: number }) => string;
	/** Record what is typed; null puts the saved amount back. */
	set: (id: string, text: string | null) => void;
	/** A refused save for that row (from the page's form result, without JavaScript). */
	error: (id: string) => string | null;
}
