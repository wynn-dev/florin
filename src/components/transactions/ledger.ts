import type {
  Transaction,
  TransactionPage,
  TransactionScope,
} from "@/shared/types"

/** Kept, dimmed rows have left the server's uncategorised set. Don't skip
 * their replacements when loading another page of the review queue. */
export function nextOffset(
  last: TransactionPage,
  pages: TransactionPage[],
  offset: number,
  uncategorized?: boolean
) {
  if (!last.items.length || offset + last.items.length >= last.total)
    return undefined
  return pages.reduce(
    (n, p) =>
      n +
      (uncategorized
        ? p.items.filter((t) => t.categoryId === null).length
        : p.items.length),
    0
  )
}

/** The ledger is sorted by date then id, both descending. Don't load even
 * older pages for a deleted row or a link outside the current filter. */
export function olderThanPage(
  target: Pick<Transaction, "id" | "date">,
  last: Pick<Transaction, "id" | "date">
) {
  return (
    target.date < last.date ||
    (target.date === last.date && target.id < last.id)
  )
}

/** Spending reports and budget activity show money out as positive. Retain the
 * sign of a net refund; cash flow and income already use the ledger's sign. */
export function scopeAmount(scope: TransactionScope, net: number) {
  return scope === "income" || scope === "cash" || net === 0 ? net : -net
}
