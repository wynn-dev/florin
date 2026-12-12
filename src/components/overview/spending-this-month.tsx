import { useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "lucide-react"
import { live } from "./live"
import { MonthChart } from "./month-chart"
import { canCompare, drivers, entries, period } from "./month-review"
import type { SpendingByDay, SpendingReport } from "@/shared/reports"
import { Money } from "@/components/money"
import { QueryState, SkeletonRows } from "@/components/states"
import { queries } from "@/lib/api"
import {
  addDays,
  firstDay,
  formatDate,
  formatMoney,
  formatMonthShort,
} from "@/lib/format"

export function SpendingThisMonth({
  data,
  currency,
  through,
  onChange,
}: {
  data: SpendingByDay
  currency: string
  through?: string
  onChange: (through?: string) => void
}) {
  const range = period(data, through)
  const report = useQuery({
    ...queries.spending(range),
    ...live,
    placeholderData: keepPreviousData,
  })
  const [preview, setPreview] = useState<number | null>(null)
  const { current, previous } = data
  const day = preview ?? Number(range.to.slice(8))
  const to = addDays(range.from, day - 1)
  const spent = current.days[day - 1]
  const daily = spent - (current.days[day - 2] ?? 0)
  const prior = previous.days[day - 1]
  const history = report.data?.dataFrom
  const compare = !!history && history <= firstDay(previous.month)
  const delta = spent - prior
  const money = (v: number) => formatMoney(v, currency)
  const headline = money(spent)
  const select = (next: number) => {
    setPreview(null)
    onChange(
      next === current.days.length ? undefined : addDays(range.from, next - 1)
    )
  }
  return (
    <section className="@container min-w-0 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-kicker">
          Net spending · {formatDate(range.from)}
          {day > 1 && ` – ${formatDate(to)}`}
        </h2>
        <Link
          to="/transactions"
          search={entries(range.from, to)}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Entries <ArrowUpRightIcon className="size-3.5" />
        </Link>
      </div>
      <Link
        to="/transactions"
        search={entries(range.from, to)}
        className="drill text-display mt-1 block w-fit max-w-full"
        style={{
          fontSize:
            headline.length > 10
              ? `min(3.5rem, ${150 / headline.length}cqi)`
              : undefined,
        }}
      >
        <Money cents={spent} currency={currency} />
      </Link>
      <div className="mt-1 flex min-h-6 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {compare && prior !== undefined ? (
          <>
            <p>
              <span className="font-medium tabular-nums">
                {delta === 0
                  ? "Same"
                  : `${money(Math.abs(delta))} ${delta > 0 ? "more" : "less"}`}
              </span>
              <span className="text-muted-foreground">
                {" "}
                {delta === 0 ? "as" : "than"} this time last month
              </span>
            </p>
            <Link
              to="/transactions"
              search={entries(
                firstDay(previous.month),
                addDays(firstDay(previous.month), day - 1)
              )}
              className="drill inline-flex min-h-11 items-center gap-1.5 text-[13px] text-muted-foreground tabular-nums hover:text-foreground md:min-h-9"
            >
              <span className="w-4 border-t-2 border-dashed border-chart-muted" />
              {formatMonthShort(previous.month)}{" "}
              <Money cents={prior} currency={currency} />
            </Link>
          </>
        ) : (
          report.data && (
            <p className="text-muted-foreground">
              {!history
                ? "No entries in your budget accounts yet."
                : compare
                  ? `Only ${previous.days.length} days last month.`
                  : `History starts ${formatDate(history)}. No full comparison yet.`}
            </p>
          )
        )}
      </div>
      <MonthChart
        data={data}
        day={day}
        currency={currency}
        compare={compare}
        onPreview={setPreview}
        onSelect={select}
      />
      {current.days.length > 1 && (history || through) && (
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
          <div className="-ml-2 flex items-center">
            <button
              type="button"
              aria-label="Previous day"
              className="grid size-11 place-items-center rounded-md hover:bg-muted disabled:opacity-30 md:size-9"
              disabled={day === 1}
              onClick={() => select(day - 1)}
            >
              <ChevronLeftIcon className="size-4" />
            </button>
            <span className="min-w-14 text-center font-medium tabular-nums">
              {formatDate(to)}
            </span>
            <button
              type="button"
              aria-label="Next day"
              className="grid size-11 place-items-center rounded-md hover:bg-muted disabled:opacity-30 md:size-9"
              disabled={day === current.days.length}
              onClick={() => select(day + 1)}
            >
              <ChevronRightIcon className="size-4" />
            </button>
            {day !== current.days.length && (
              <button
                type="button"
                className="min-h-11 px-1 text-muted-foreground hover:text-foreground md:min-h-9"
                onClick={() => select(current.days.length)}
              >
                Today
              </button>
            )}
          </div>
          <Link
            to="/transactions"
            search={entries(to, to)}
            className="drill inline-flex min-h-11 items-center gap-1 tabular-nums md:min-h-9"
            aria-label={`Net spending on ${formatDate(to)}: ${money(daily)}. Open entries`}
          >
            <span className="mr-1 hidden text-muted-foreground @sm:inline">
              That day
            </span>
            <Money cents={daily} currency={currency} />
            <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
          </Link>
        </div>
      )}
      <div className="border-rule mt-4 border-t pt-5">
        {report.isPlaceholderData || preview !== null ? (
          <SkeletonRows rows={4} />
        ) : (
          <QueryState
            query={report}
            skeleton={<SkeletonRows rows={4} />}
            error="Couldn’t load the breakdown."
          >
            {(details) => <Breakdown report={details} currency={currency} />}
          </QueryState>
        )}
      </div>
    </section>
  )
}

function Breakdown({
  report,
  currency,
}: {
  report: SpendingReport
  currency: string
}) {
  const { from, to, previousFrom, previousTo } = report
  const compare = canCompare(report)
  const rows = drivers(report)
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-title">
          {compare ? "Biggest changes" : "By category"}
        </h3>
        <Link
          to="/reports/$report"
          params={{ report: "spending" }}
          search={{ range: "custom", from, to }}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Full report <ArrowUpRightIcon className="size-3.5" />
        </Link>
      </div>
      {rows.length ? (
        <table className="mt-2 w-full table-fixed text-right [overflow-wrap:anywhere] tabular-nums">
          <thead className="text-kicker">
            <tr>
              <th className="w-1/3 py-2 text-left font-normal">
                Category · {currency}
              </th>
              {compare && (
                <th className="hidden font-normal sm:table-cell">
                  {formatMonthShort(previousFrom)}
                </th>
              )}
              <th className="font-normal">{formatMonthShort(from)}</th>
              {compare && <th className="font-normal">Change</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ categoryId, name, amount, previous, change }) => {
              const now = entries(from, to, categoryId)
              const before = entries(previousFrom, previousTo, categoryId)
              return (
                <tr
                  key={categoryId ?? "none"}
                  className="group border-rule border-t hover:bg-muted/50"
                >
                  <th className="text-left font-medium">
                    <Link
                      to="/transactions"
                      search={compare && !amount ? before : now}
                      className="block truncate py-3 decoration-dotted underline-offset-4 group-hover:underline focus-visible:underline md:py-2.5"
                      title={name}
                    >
                      {name}
                    </Link>
                  </th>
                  {compare && (
                    <td className="hidden text-muted-foreground sm:table-cell">
                      <Link
                        to="/transactions"
                        search={before}
                        className="drill block py-3 pl-1 md:py-2.5"
                      >
                        <Money
                          cents={previous}
                          currency={currency}
                          symbol={false}
                          className="whitespace-normal"
                        />
                      </Link>
                    </td>
                  )}
                  <td>
                    <Link
                      to="/transactions"
                      search={now}
                      className="drill block py-3 pl-1 md:py-2.5"
                    >
                      <Money
                        cents={amount}
                        currency={currency}
                        symbol={false}
                        className="whitespace-normal"
                      />
                    </Link>
                  </td>
                  {compare && (
                    <td className="pl-1 font-medium">
                      <Money
                        cents={change}
                        currency={currency}
                        symbol={false}
                        signed
                        className="whitespace-normal text-foreground"
                      />
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <p className="py-4 text-muted-foreground">
          {compare
            ? "No net changes by category."
            : "No net spending in this period."}
        </p>
      )}
    </>
  )
}
