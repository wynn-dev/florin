import type {
  Account,
  CategoryGroup,
  Transaction,
  TransactionPage,
} from "@/shared/types"
import type { TransactionSearch } from "./search"

/** Apply only the part of a drill-through the list API can't express. Mirrors
 * reports.ts and budget.ts: refunds follow the category, not the amount sign. */
export function ledgerRows(
  rows: Transaction[],
  { accountId, accountIds, scope }: TransactionSearch,
  accounts: Map<number, Account>,
  groups: CategoryGroup[]
) {
  if (!scope && !accountIds) return rows
  const selected = accountId ? [accountId] : accountIds
  const inRange = (id: number) => !selected || selected.includes(id)
  const cash = (id: number) => {
    const a = accounts.get(id)
    return (
      a?.onBudget &&
      inRange(id) &&
      ["checking", "savings", "cash"].includes(a.type)
    )
  }
  const categories = new Map(
    groups.flatMap((g) =>
      g.categories.map(
        (c) =>
          [c.id, { income: g.isIncome, outsideGoal: c.outsideGoal }] as const
      )
    )
  )
  return rows.filter((t) => {
    if (!inRange(t.accountId)) return false
    if (!scope) return true
    if (!accounts.get(t.accountId)?.onBudget) return false
    const category =
      t.categoryId === null ? undefined : categories.get(t.categoryId)
    // Budget activity sums expense groups only, including transfers to tracking.
    if (scope === "budget") return category?.income === false
    // Reports exclude the opening category, not uncategorised payees that
    // happen to be named “Starting balance”.
    if (t.startingBalance && t.categoryId !== null) return false
    if (scope === "cash")
      return (
        cash(t.accountId) && !(t.transferAccountId && cash(t.transferAccountId))
      )
    if (t.transferId !== null) return false
    if (scope === "income") return category?.income
    return !category?.income && !(scope === "goal" && category?.outsideGoal)
  })
}

/** For a locally narrowed result only, never add amounts across currencies. */
export function ledgerSums(
  rows: Transaction[],
  accounts: Map<number, Account>
): TransactionPage["sums"] {
  const totals = new Map<string, number>()
  for (const t of rows) {
    const currency = accounts.get(t.accountId)?.currency
    if (!currency) return []
    totals.set(currency, (totals.get(currency) ?? 0) + t.amount)
  }
  return Array.from(totals, ([currency, amount]) => ({ currency, amount }))
}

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
