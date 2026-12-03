import { useRef, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { formatDate, formatMoney } from "@/lib/format"
import { schwabFileKind } from "@/shared/schwab"
import type { Account } from "@/shared/types"
import type { SchwabFileKind, SchwabImportResult } from "@/shared/schwab"
import { invalidateAfterEdit } from "@/components/transactions/queries"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"

type Picked = Partial<Record<SchwabFileKind, { name: string; text: string }>>

const KINDS: [SchwabFileKind, string, string][] = [
  ["positions", "Positions", "Accounts › Positions › Export"],
  ["transactions", "Transactions", "Accounts › History › Export"],
]

/**
 * An investment account's ⋯ › Import Schwab files: drop Schwab's Positions
 * file, its Transactions file, or both; florin tells them apart.
 */
export function ImportSchwabDialog({
  open,
  onOpenChange,
  account,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  account: Account
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-lg">
        {open && (
          <ImportFlow account={account} onDone={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ImportFlow({
  account,
  onDone,
}: {
  account: Account
  onDone: () => void
}) {
  const client = useQueryClient()
  const [files, setFiles] = useState<Picked>({})
  const [error, setError] = useState<string | null>(null)

  const take = async (list: File[]) => {
    if (!list.length) return
    const next = { ...files }
    const unknown: string[] = []
    for (const f of list) {
      const text = await f.text()
      const kind = schwabFileKind(text)
      if (kind) next[kind] = { name: f.name, text }
      else unknown.push(f.name)
    }
    setFiles(next)
    setError(
      unknown.length
        ? `${unknown.join(", ")} ${unknown.length === 1 ? "isn't" : "aren't"} Schwab's positions or transactions file.`
        : null
    )
  }

  const run = useMutation({
    mutationFn: () =>
      api<SchwabImportResult>(`/accounts/${account.id}/schwab`, {
        method: "POST",
        body: {
          positions: files.positions?.text,
          transactions: files.transactions?.text,
          fileNames: KINDS.map(([k]) => files[k]?.name).filter(Boolean),
        },
      }),
    onSuccess: (result) => {
      invalidateAfterEdit(client)
      onDone()
      toast(summary(result, account.currency))
    },
    onError: (e) => setError(e.message),
  })

  return (
    <>
      <DialogHeader className="px-6 pt-5 pb-4">
        <DialogTitle className="text-base">Import Schwab files</DialogTitle>
        <DialogDescription>
          Download them from schwab.com, then drop one or both here.
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4 px-6 pb-6">
        <DropZone onFiles={(list) => void take(list)} />
        <ul className="flex flex-col divide-y rounded-lg border text-sm">
          {KINDS.map(([kind, label, where]) => (
            <li key={kind} className="flex items-baseline gap-3 px-3 py-2">
              <span className="w-24 shrink-0 font-medium">{label}</span>
              {files[kind] ? (
                <span className="min-w-0 truncate">{files[kind].name}</span>
              ) : (
                <span className="text-muted-foreground">{where}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <DialogFooter className="mx-0 mb-0 flex-row items-center rounded-b-xl border-t bg-muted/40 px-6 py-3 sm:justify-between">
        <span role="alert" className="min-w-0 text-sm text-negative">
          {error}
        </span>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <Button
            disabled={
              (!files.positions && !files.transactions) || run.isPending
            }
            onClick={() => run.mutate()}
          >
            {run.isPending && <Spinner />}
            Import
          </Button>
        </div>
      </DialogFooter>
    </>
  )
}

/** "8 holdings, worth $51,000.00 on 3 Dec · 12 transactions added, 4 already in florin" */
function summary(result: SchwabImportResult, currency: string): string {
  const parts: string[] = []
  if (result.value)
    parts.push(
      `${result.holdings} ${result.holdings === 1 ? "holding" : "holdings"}, worth ${formatMoney(result.value.value, currency)} on ${formatDate(result.value.date)}`
    )
  if (result.added || result.skipped || !result.value)
    parts.push(
      `${result.added} ${result.added === 1 ? "transaction" : "transactions"} added${result.skipped ? `, ${result.skipped} already in florin` : ""}`
    )
  return parts.join(" · ")
}

function DropZone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return (
    <button
      type="button"
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        onFiles(Array.from(e.dataTransfer.files))
      }}
      className={cn(
        "flex h-28 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-foreground/20 text-sm transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50",
        over && "border-foreground/40 bg-muted/50"
      )}
    >
      <span className="font-medium">Drop Schwab's CSV files here</span>
      <span className="text-muted-foreground">or choose them</span>
      <input
        ref={input}
        type="file"
        multiple
        accept=".csv,text/csv,text/plain"
        className="hidden"
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []))
          e.target.value = ""
        }}
      />
    </button>
  )
}
