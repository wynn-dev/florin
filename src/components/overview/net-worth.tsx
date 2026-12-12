import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowUpRightIcon } from "lucide-react"
import { AccountsList } from "./accounts-list"
import { live } from "./live"
import type { Account } from "@/shared/types"
import { Money } from "@/components/money"
import { QueryState, SkeletonFigure } from "@/components/states"
import { queries } from "@/lib/api"
import { formatDate, formatMoney } from "@/lib/format"

export function NetWorth({
  currency,
  accounts,
}: {
  currency: string
  accounts: Account[]
}) {
  const query = useQuery({ ...queries.netWorth({ step: "week" }), ...live })
  return (
    <section className="border-rule space-y-3 border-t pt-5 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-title">Net worth</h2>
        <Link
          to="/accounts"
          className="inline-flex min-h-11 items-center text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Accounts
        </Link>
      </div>
      <QueryState
        query={query}
        skeleton={<SkeletonFigure />}
        error="Couldn’t load net worth."
      >
        {(report) => {
          const first = report.points[0]
          const last = report.points.at(-1)
          return (
            <Link
              to="/reports/$report"
              params={{ report: "net-worth" }}
              className="group block min-h-11"
            >
              <div className="text-figure flex items-center gap-1 decoration-dotted underline-offset-4 group-hover:underline group-focus-visible:underline">
                {last ? (
                  <Money cents={last.netWorth} currency={currency} />
                ) : (
                  "No valuations yet"
                )}
                <ArrowUpRightIcon className="size-4 text-muted-foreground group-hover:text-foreground" />
              </div>
              {report.leftOut.length > 0 ? (
                <p className="text-warning">
                  Missing rates: excludes {report.leftOut.join(", ")}
                </p>
              ) : (
                !report.missingRates &&
                first &&
                last &&
                first !== last &&
                report.dataFrom && (
                  <p className="text-[13px] text-muted-foreground">
                    {formatMoney(last.netWorth - first.netWorth, currency, {
                      signed: true,
                    })}{" "}
                    since {formatDate(first.date)}
                  </p>
                )
              )}
            </Link>
          )
        }}
      </QueryState>
      <AccountsList accounts={accounts} />
    </section>
  )
}
