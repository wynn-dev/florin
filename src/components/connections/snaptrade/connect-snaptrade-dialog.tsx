// Connecting SnapTrade: the two keys from SnapTrade's API Key page (skipped
// when only the account changes), then SnapTrade's account and the florin
// investment account to keep it in (or a new one). florin checks both with
// SnapTrade before it keeps anything, then syncs.
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useConnectSnapTrade, useSnapTradeAccounts } from "./use-snaptrade"
import type { SnapTradeAccount, SnapTradeKeys } from "@/shared/snaptrade"
import type { Account } from "@/shared/types"
import { queries } from "@/lib/api"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"

type DialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Keep the saved keys and only pick the account again. */
  savedKeys?: boolean
}

export function ConnectSnapTradeDialog({
  open,
  onOpenChange,
  savedKeys = false,
}: DialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {savedKeys ? "Choose the account" : "Connect SnapTrade"}
          </DialogTitle>
          {!savedKeys && (
            <DialogDescription>
              Paste the Client ID and Consumer Key from SnapTrade&rsquo;s
              dashboard, under API Key.
            </DialogDescription>
          )}
        </DialogHeader>
        {open && (
          <Steps savedKeys={savedKeys} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Steps({
  savedKeys,
  onDone,
}: {
  savedKeys: boolean
  onDone: () => void
}) {
  const [keys, setKeys] = useState<SnapTradeKeys | null>(null)
  const accounts = useSnapTradeAccounts()
  const { mutate } = accounts
  // With saved keys, ask SnapTrade for the accounts straight away.
  useEffect(() => {
    if (savedKeys) mutate({})
  }, [savedKeys, mutate])
  if (accounts.data)
    return <Pick keys={keys} choices={accounts.data} onDone={onDone} />
  if (savedKeys)
    return accounts.isError ? (
      <FieldError>{accounts.error.message}</FieldError>
    ) : (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner /> Asking SnapTrade for your accounts…
      </p>
    )
  return (
    <KeysForm
      pending={accounts.isPending}
      error={accounts.isError ? accounts.error.message : null}
      onSubmit={(k) => {
        setKeys(k)
        accounts.mutate(k)
      }}
    />
  )
}

function KeysForm({
  pending,
  error,
  onSubmit,
}: {
  pending: boolean
  error: string | null
  onSubmit: (keys: SnapTradeKeys) => void
}) {
  const [clientId, setClientId] = useState("")
  const [consumerKey, setConsumerKey] = useState("")
  const ready = clientId.trim() !== "" && consumerKey.trim() !== ""
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready && !pending)
          onSubmit({
            clientId: clientId.trim(),
            consumerKey: consumerKey.trim(),
          })
      }}
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="snaptrade-client">Client ID</FieldLabel>
          <Input
            id="snaptrade-client"
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            disabled={pending}
            autoFocus
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="snaptrade-key">Consumer Key</FieldLabel>
          <Input
            id="snaptrade-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={consumerKey}
            onChange={(e) => setConsumerKey(e.target.value)}
            disabled={pending}
          />
        </Field>
        {error && <FieldError>{error}</FieldError>}
      </FieldGroup>
      <DialogFooter>
        <Button type="submit" disabled={!ready || pending}>
          {pending && <Spinner />}
          Next
        </Button>
      </DialogFooter>
    </form>
  )
}

/** A florin account SnapTrade's account can go into: an investment account in its currency that no other connection keeps. */
function fits(a: Account, choice: SnapTradeAccount | undefined): boolean {
  return (
    a.type === "investment" &&
    !a.closed &&
    (!a.provider || a.provider === "snaptrade") &&
    (!choice?.currency || a.currency === choice.currency)
  )
}

function Pick({
  keys,
  choices,
  onDone,
}: {
  keys: SnapTradeKeys | null
  choices: SnapTradeAccount[]
  onDone: () => void
}) {
  const all = useQuery(queries.accounts()).data ?? []
  const connect = useConnectSnapTrade()
  const [remoteId, setRemoteId] = useState(choices[0]?.id ?? "")
  const remote = choices.find((c) => c.id === remoteId)
  const options = all.filter((a) => fits(a, remote))
  // The account SnapTrade already keeps, else one named like the broker
  // (an account filled from Schwab's files), else a new one.
  const broker = remote?.name.split(" · ")[0].toLowerCase() ?? ""
  const suggested =
    options.find((a) => a.provider === "snaptrade") ??
    options.find((a) => broker && a.name.toLowerCase().includes(broker))
  const [picked, setPicked] = useState<string | null>(null)
  const target = picked ?? (suggested ? String(suggested.id) : "new")

  if (!choices.length)
    return (
      <p className="text-sm">
        SnapTrade has no investment account for these keys yet. Link your
        brokerage in SnapTrade&rsquo;s dashboard under Connections first, then
        come back.
      </p>
    )
  return (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        if (connect.isPending || !remote) return
        connect.mutate(
          {
            ...(keys ?? {}),
            snaptradeAccountId: remote.id,
            accountId: target === "new" ? null : Number(target),
          },
          { onSuccess: onDone }
        )
      }}
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor="snaptrade-remote">In SnapTrade</FieldLabel>
          {choices.length === 1 ? (
            <p id="snaptrade-remote" className="text-sm">
              {remote?.name}
            </p>
          ) : (
            <Select value={remoteId} onValueChange={setRemoteId}>
              <SelectTrigger id="snaptrade-remote" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="snaptrade-target">In florin</FieldLabel>
          <Select value={target} onValueChange={setPicked}>
            <SelectTrigger id="snaptrade-target" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="new">New investment account</SelectItem>
              {options.map((a) => (
                <SelectItem key={a.id} value={String(a.id)}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            An account filled from Schwab&rsquo;s files keeps its rows; florin
            adds only what they don&rsquo;t have.
          </FieldDescription>
        </Field>
        {connect.isError && <FieldError>{connect.error.message}</FieldError>}
      </FieldGroup>
      <DialogFooter className="items-center">
        {connect.isPending && (
          <span className="mr-auto text-sm text-muted-foreground">
            Syncing with SnapTrade…
          </span>
        )}
        <Button type="submit" disabled={connect.isPending || !remote}>
          {connect.isPending && <Spinner />}
          Connect
        </Button>
      </DialogFooter>
    </form>
  )
}
