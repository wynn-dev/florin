import type { TransactionPage } from "@/shared/types"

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
