import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowUpRightIcon } from "lucide-react"
import { live } from "./live"
import { planProgress } from "./month-review"
import { Money } from "@/components/money"
import { QueryState, SkeletonFigure } from "@/components/states"
import { queries } from "@/lib/api"
import { formatLeft, formatMonthShort } from "@/lib/format"
import { cn } from "@/lib/utils"

// A whole-month plan, independent of the selected date. Budget activity can
// include transfers to tracking accounts and omits uncategorised spending.
export function ThisMonth({
  currency,
  month,
}: {
  currency: string
  month: string
}) {
  const query = useQuery({ ...queries.budget(month), ...live })
  return (
    <section className="space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-title">
          {formatMonthShort(month)}{" "}
          {query.data?.goal ? "spending goal" : "budget"}
        </h2>
        <Link
          to="/budget/$month"
          params={{ month }}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Edit plan <ArrowUpRightIcon className="size-3.5" />
        </Link>
      </div>
      <QueryState
        query={query}
        skeleton={<SkeletonFigure />}
        error="Couldn’t load the budget."
      >
        {(budget) => {
          const { goal, toBudget } = budget
          const { target, used, search } = planProgress(budget)
          const over = budget.groups
            .flatMap((g) => g.categories)
            .filter((c) => c.available < 0)
            .sort((a, b) => a.available - b.available)
          return (
            <>
              {target > 0 ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <Link
                      to="/transactions"
                      search={search}
                      className="drill inline-flex min-h-11 items-center md:min-h-9"
                    >
                      <Money
                        cents={used}
                        currency={currency}
                        className="text-figure"
                      />
                    </Link>
                    <span className="text-[13px] text-muted-foreground">
                      of <Money cents={target} currency={currency} />{" "}
                      {goal ? "" : "planned"}
                    </span>
                  </div>
                  <div aria-hidden className="h-[3px] overflow-hidden bg-muted">
                    <div
                      className={cn(
                        "h-full",
                        used > target ? "bg-negative" : "bg-chart-ink"
                      )}
                      style={{
                        width: `${Math.max(0, Math.min(1, used / target)) * 100}%`,
                      }}
                    />
                  </div>
                  <div className="text-[13px] text-muted-foreground">
                    {goal ? (
                      <>
                        <span className={cn(goal.left < 0 && "text-negative")}>
                          {formatLeft(goal.left, currency)}
                          {goal.left >= 0 && " left"}
                        </span>
                        {budget.groups.some((g) =>
                          g.categories.some((c) => c.outsideGoal)
                        ) && " · some categories excluded"}
                      </>
                    ) : (
                      "Categorised only · includes transfers"
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[13px] text-muted-foreground">
                  No money planned this month.
                </p>
              )}
              <div className="flex flex-col">
                {toBudget !== 0 && (
                  <Link
                    to="/budget/$month"
                    params={{ month }}
                    className={cn(
                      "-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-md px-2 hover:bg-muted/60 md:min-h-10",
                      toBudget < 0 && "text-negative"
                    )}
                  >
                    <span>
                      {toBudget > 0 ? "Ready to assign" : "Over-assigned"}
                    </span>
                    <Money cents={Math.abs(toBudget)} currency={currency} />
                  </Link>
                )}
                {over.slice(0, 3).map((c) => (
                  <Link
                    key={c.id}
                    search={{ categoryId: c.id }}
                    to="/budget/$month"
                    params={{ month }}
                    className="-mx-2 flex min-h-11 items-center justify-between gap-2 rounded-md px-2 hover:bg-muted/60 md:min-h-10"
                  >
                    <span className="truncate">{c.name}</span>
                    <span className="text-negative tabular-nums">
                      {formatLeft(c.available, currency)}
                    </span>
                  </Link>
                ))}
                {over.length > 3 && (
                  <Link
                    to="/budget/$month"
                    params={{ month }}
                    search={{ over: true }}
                    className="inline-flex min-h-11 items-center text-muted-foreground hover:text-foreground md:min-h-9"
                  >
                    {over.length - 3} more over plan
                  </Link>
                )}
              </div>
            </>
          )
        }}
      </QueryState>
    </section>
  )
}
