import { useQuery } from "@tanstack/react-query"
import { Link, createFileRoute } from "@tanstack/react-router"
import { ArrowRightIcon } from "lucide-react"
import { ConnectBankDialog } from "@/components/connections/enable-banking/connect-bank-dialog"
import { live } from "@/components/overview/live"
import { syncSummary, useConnections } from "@/components/sync-status"
import { NetWorth } from "@/components/overview/net-worth"
import { SpendingThisMonth } from "@/components/overview/spending-this-month"
import { ThisMonth } from "@/components/overview/this-month"
import { Page } from "@/components/page"
import { QueryState, SkeletonChart } from "@/components/states"
import { RenewalsEntry } from "@/components/subscriptions/renewals-entry"
import { Button } from "@/components/ui/button"
import { queries } from "@/lib/api"
import { currentMonth, formatMonth } from "@/lib/format"

export const Route = createFileRoute("/_app/")({
  validateSearch: (raw: Record<string, unknown>): { through?: string } => ({
    through:
      typeof raw.through === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.through)
        ? raw.through
        : undefined,
  }),
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(queries.settings())
    void queryClient.prefetchQuery(queries.accounts())
  },
  component: Overview,
})

function Overview() {
  const settings = useQuery(queries.settings())
  const accounts = useQuery({ ...queries.accounts(), ...live })
  // Share the server's changing day boundary with the plan, even when the
  // page stays open across midnight and no account balance changes.
  const daily = useQuery({
    ...queries.spendingByDay(),
    ...live,
    enabled: !!accounts.data?.length,
  })
  const month = daily.data?.current.month ?? currentMonth()
  const connections = useConnections()
  const sync = syncSummary(connections)
  const header = {
    title: formatMonth(month).replace(/\s*\d{4}$/, ""),
    dateline: sync?.tone === "ok" ? sync.text : undefined,
  }
  const { through } = Route.useSearch()
  const navigate = Route.useNavigate()
  const renewals = (
    <div className="border-rule [&_h2]:text-title border-t pt-5 [&_a.flex]:min-h-11 [&_a.flex]:items-center md:[&_a.flex]:min-h-10">
      <RenewalsEntry />
    </div>
  )
  return (
    <Page
      {...header}
      actions={
        <Link
          to="/activity"
          className="inline-flex min-h-11 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground md:min-h-9"
        >
          Activity <ArrowRightIcon className="size-3.5" />
        </Link>
      }
    >
      <QueryState
        query={accounts}
        skeleton={<SkeletonChart />}
        error="Couldn’t load accounts."
      >
        {(all) =>
          all.length === 0 ? (
            <div className="mx-auto w-full max-w-xl space-y-10 py-12">
              <h2 className="text-headline">Add your first account</h2>
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link to="/accounts" search={{ add: "choose" }}>
                    Add account
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link to="/accounts" search={{ add: "bank" }}>
                    Connect a bank
                  </Link>
                </Button>
              </div>
              {renewals}
            </div>
          ) : (
            <QueryState
              query={settings}
              skeleton={<SkeletonChart />}
              error="Couldn’t load currency settings."
            >
              {({ currency }) => (
                <div className="mx-auto grid w-full max-w-7xl gap-8 pt-3 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)] xl:gap-12">
                  <QueryState
                    query={daily}
                    skeleton={<SkeletonChart height={360} />}
                    error="Couldn’t load daily spending."
                  >
                    {(data) => (
                      <SpendingThisMonth
                        key={data.current.month}
                        data={data}
                        currency={currency}
                        through={through}
                        onChange={(date) =>
                          void navigate({
                            search: { through: date },
                            replace: true,
                            resetScroll: false,
                          })
                        }
                      />
                    )}
                  </QueryState>
                  <aside className="border-rule flex min-w-0 flex-col gap-6 border-t pt-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8 xl:pl-10">
                    <ThisMonth
                      currency={currency}
                      month={month}
                      connections={connections}
                    />
                    {renewals}
                    <NetWorth currency={currency} accounts={all} />
                  </aside>
                </div>
              )}
            </QueryState>
          )
        }
      </QueryState>
      <ConnectBankDialog open={false} onOpenChange={() => {}} />
    </Page>
  )
}
