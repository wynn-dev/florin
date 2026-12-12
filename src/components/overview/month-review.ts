import type { SpendingByDay, SpendingReport } from "@/shared/reports"
import type { BudgetMonth } from "@/shared/types"
import { addDays, firstDay, lastDay } from "@/lib/format"

// The server's last point is today in the configured time zone. Ignore a
// bookmark from a previous month rather than mapping it to the same day here.
export function period({ current }: SpendingByDay, through?: string) {
  const from = firstDay(current.month)
  const end = addDays(from, current.days.length - 1)
  const to = through && through >= from && through <= end ? through : end
  return { from, to }
}

// Spending's comparison clamps March 30 to February 28. Here the two
// windows must have the *same number of days*, even at the end of a month.
export function canCompare(report: SpendingReport) {
  return (
    !!report.dataFrom &&
    report.dataFrom <= report.previousFrom &&
    report.to.slice(8) === report.previousTo.slice(8)
  )
}

export function drivers(report: SpendingReport) {
  const compare = canCompare(report)
  return report.groups
    .flatMap((group) => group.categories)
    .map((row) => ({
      ...row,
      change: compare ? row.amount - row.previous : row.amount,
    }))
    .filter((row) => row.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 3)
}

export function entries(from: string, to: string, categoryId?: number | null) {
  const category =
    categoryId === null
      ? { uncategorized: true }
      : categoryId
        ? { categoryIds: [categoryId] }
        : {}
  return { scope: "spending" as const, from, to, ...category }
}

// The full calendar month, not the chart selection. A goal excludes selected
// categories; category activity includes assigned off-budget transfers.
export function planProgress({
  month,
  goal,
  activity,
  budgeted,
}: Pick<BudgetMonth, "month" | "goal" | "activity" | "budgeted">) {
  return {
    used: goal?.spent ?? (-activity || 0),
    target: goal?.amount ?? budgeted,
    search: {
      scope: goal ? ("goal" as const) : ("budget" as const),
      from: firstDay(month),
      to: lastDay(month),
    },
  }
}
