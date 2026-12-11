// Settings › Connections › SnapTrade: the keys, every linked account with
// Unlink, Link account to add another, the last sync with Sync now, errors in
// plain words when there are any, and Disconnect. The section heading is the
// Settings page's.
import { useState } from "react"
import { toast } from "sonner"
import { ConnectSnapTradeDialog } from "./connect-snaptrade-dialog"
import {
  useDisconnectSnapTrade,
  useSnapTradeStatus,
  useSyncSnapTrade,
  useUnlinkSnapTradeAccount,
} from "./use-snaptrade"
import type { SnapTradeDialogMode } from "./connect-snaptrade-dialog"
import type { SnapTradeStatus } from "@/shared/snaptrade"
import { formatDate, formatDayTime } from "@/lib/format"
import { Money } from "@/components/money"
import { Aside, SettingsRow } from "@/components/settings/row"
import { SectionError, SkeletonRows } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

export function SnapTradeSettings() {
  const status = useSnapTradeStatus()
  if (status.isPending) return <SkeletonRows rows={3} />
  if (status.isError)
    return (
      <SectionError
        onRetry={() => void status.refetch()}
        retrying={status.isFetching}
      />
    )
  return <Rows status={status.data} />
}

function Rows({ status }: { status: SnapTradeStatus }) {
  const [dialog, setDialog] = useState<SnapTradeDialogMode | null>(null)
  const sync = useSyncSnapTrade()
  const unlink = useUnlinkSnapTradeAccount()
  const disconnect = useDisconnectSnapTrade()
  const running = status.running || sync.isPending
  const hasAccountErrors = status.accounts.some((a) => a.lastError)

  return (
    <>
      <SettingsRow title="Keys">
        <Aside>
          {status.keys.set
            ? `Set${status.keys.setAt ? ` · added ${formatDate(status.keys.setAt.slice(0, 10))}` : ""}`
            : "Not set"}
        </Aside>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            setDialog(
              status.keys.set && status.accounts.length > 0 ? "keys" : "connect"
            )
          }
        >
          {status.keys.set ? "Change" : "Connect"}
        </Button>
      </SettingsRow>
      {status.keys.set &&
        status.accounts.map((account) => (
          <div key={account.id} className="border-b py-3">
            <div className="flex min-h-8 items-center justify-between gap-4 sm:gap-6">
              <a
                href={`/accounts/${account.id}`}
                className="min-w-0 truncate text-sm font-medium hover:underline"
              >
                {account.name}
              </a>
              <div className="flex shrink-0 items-center gap-2">
                {account.value !== null && (
                  <Money
                    cents={account.value}
                    currency={account.currency}
                    className="text-sm"
                  />
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={unlink.isPending || running}
                  onClick={() =>
                    unlink.mutate(account.id, {
                      onError: (e) => toast.error(e.message),
                    })
                  }
                >
                  Unlink
                </Button>
              </div>
            </div>
            {account.lastError && (
              <p role="alert" className="mt-1 text-sm text-negative">
                {account.lastError}
              </p>
            )}
          </div>
        ))}
      {status.keys.set && (
        <SettingsRow
          title={status.accounts.length ? "Another account" : "Accounts"}
        >
          {!status.accounts.length && <Aside>None linked</Aside>}
          <Button
            variant="outline"
            size="sm"
            disabled={running}
            onClick={() => setDialog("link")}
          >
            Link account
          </Button>
        </SettingsRow>
      )}
      {status.configured && (
        <SettingsRow title="Last sync">
          <Aside>
            {running
              ? "Syncing…"
              : status.lastSyncAt
                ? formatDayTime(status.lastSyncAt)
                : "None yet"}
          </Aside>
          <Button
            variant="outline"
            size="sm"
            disabled={running}
            onClick={() => sync.mutate()}
          >
            {running && <Spinner />}
            Sync now
          </Button>
        </SettingsRow>
      )}
      {status.keys.set && status.lastError && !hasAccountErrors && (
        <p role="alert" className="border-b py-3 text-sm text-negative">
          {status.lastError}
        </p>
      )}
      {status.keys.set && (
        <SettingsRow title="Connection">
          <Button
            variant="outline"
            size="sm"
            disabled={disconnect.isPending || running}
            onClick={() =>
              disconnect.mutate(undefined, {
                onError: (e) => toast.error(e.message),
              })
            }
          >
            Disconnect
          </Button>
        </SettingsRow>
      )}
      {dialog && (
        <ConnectSnapTradeDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          mode={dialog}
          linkedExternalIds={status.accounts.map((a) => a.externalId)}
        />
      )}
    </>
  )
}
