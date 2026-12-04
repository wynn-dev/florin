// Settings › Connections › SnapTrade: the keys, the account it keeps, the
// last sync with Sync now, an error in plain words when there is one, and
// Disconnect. The section heading is the Settings page's.
import { useState } from "react"
import { ConnectSnapTradeDialog } from "./connect-snaptrade-dialog"
import {
  useDisconnectSnapTrade,
  useSnapTradeStatus,
  useSyncSnapTrade,
} from "./use-snaptrade"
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
  const [dialog, setDialog] = useState<"keys" | "account" | null>(null)
  const sync = useSyncSnapTrade()
  const disconnect = useDisconnectSnapTrade()
  const running = status.running || sync.isPending
  const account = status.account

  return (
    <>
      <SettingsRow title="Keys">
        <Aside>
          {status.keys.set
            ? `Set${status.keys.setAt ? ` · added ${formatDate(status.keys.setAt.slice(0, 10))}` : ""}`
            : "Not set"}
        </Aside>
        <Button variant="outline" size="sm" onClick={() => setDialog("keys")}>
          {status.keys.set ? "Change" : "Connect"}
        </Button>
      </SettingsRow>
      {status.keys.set && (
        <SettingsRow
          title={
            account ? (
              <a href={`/accounts/${account.id}`} className="hover:underline">
                {account.name}
              </a>
            ) : (
              "Account"
            )
          }
        >
          {account ? (
            account.value !== null && (
              <Money
                cents={account.value}
                currency={account.currency}
                className="text-sm"
              />
            )
          ) : (
            <Aside>None chosen</Aside>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDialog("account")}
          >
            {account ? "Change" : "Choose"}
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
      {status.keys.set && status.lastError && (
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
            onClick={() => disconnect.mutate()}
          >
            Disconnect
          </Button>
        </SettingsRow>
      )}
      {dialog && (
        <ConnectSnapTradeDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          savedKeys={dialog === "account"}
        />
      )}
    </>
  )
}
