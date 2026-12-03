import type { BillOccurrence } from '$lib/server/repo/bills';
import type { PaycheckDetail, PaycheckDraft } from '$lib/server/repo/paychecks';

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

/** A bill in the "also due before this paycheck arrives" line, or counted on a row. */
export type GapBill = Pick<BillOccurrence, 'billId' | 'name' | 'dueDate' | 'amountMinor'>;

/** What leads home: a saved plan, or a paycheck not planned yet (nothing is written for it). */
export type HomeLead =
	| { kind: 'plan'; paycheck: PaycheckDetail; dueBeforePayday: GapBill[] }
	| {
			kind: 'draft';
			draft: PaycheckDraft;
			/** False for `/?plan=`: no gap list, no "other payday" link, and a "‹ Back" link. */
			offered: boolean;
			/** The plan whose window holds today, for the "Open your … plan" link under the gap. */
			currentPlan: { id: string; date: string } | null;
	  };

/** One row of the "Other paychecks" card (spec 4.8). */
export type OtherRow =
	| { kind: 'plan'; id: string; date: string; leftMinor: number; dueBeforePayday: GapBill[] }
	| {
			kind: 'draft';
			date: string;
			nextDate: string;
			amountMinor: number | null;
			billCount: number;
			billTotalMinor: number;
	  };
