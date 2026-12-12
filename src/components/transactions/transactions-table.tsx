import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useWindowVirtualizer } from "@tanstack/react-virtual"
import { MoreHorizontalIcon, XIcon, ArrowRightIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { queries } from "@/lib/api"
import {
  formatDate,
  formatDayHeading,
  formatMoney,
  formatMonthTick,
  today,
  formatQuantity,
} from "@/lib/format"
import { CategoryList } from "@/components/category-picker"
import { Money } from "@/components/money"
import { EmptyState, SectionError } from "@/components/states"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { DeleteDialog } from "./delete-dialog"
import { Review } from "./review"
import { ledgerRows, ledgerSums } from "./ledger"
import { TransactionFilters } from "./filters"
import { ImportCsvDialog } from "./import-csv-dialog"
import { CategoryCell, TruncatedText, payeeText, takesCategory } from "./parts"
import {
  transactionQueries,
  useDeleteTransactions,
  useLinkTransfer,
  useUpdateTransactions,
} from "./queries"
import { hasFilters, toFilter } from "./search"
import { TransactionSheet } from "./transaction-sheet"
import { linkProblem } from "@/shared/transfers"
import type { Account, Transaction } from "@/shared/types"
import type { TransactionSearch } from "./search"

type Props = {
  /** One account's register: no Account filter or column, a running Balance column. */
  accountId?: number
  /** The filters, when the page keeps them (in its URL); otherwise the table keeps its own. */
  search?: TransactionSearch
  onSearchChange?: (next: TransactionSearch) => void
  /** Opens the page's own New transaction sheet; otherwise the table opens one. */
  onAdd?: () => void
  /** Opens the page's own CSV import; otherwise the table opens one. */
  onImport?: () => void
  /** False for an account whose balance isn't the sum of its rows (an investment's). */
  runningBalance?: boolean
}

/**
 * Every transaction, or one account's: the filter row, the virtualised
 * table (a list grouped by day on a phone), inline categorising, the bulk
 * bar and the transaction sheet.
 */
export function TransactionsTable({
  accountId,
  search: controlled,
  onSearchChange,
  onAdd,
  onImport,
  runningBalance = true,
}: Props) {
  const [local, setLocal] = useState<TransactionSearch>({})
  const search = controlled ?? local
  const setSearch = onSearchChange ?? setLocal
  // The sidebar and account panels can leave tablet-sized windows much
  // narrower than the viewport. Never squeeze the payee column to zero.
  const ledger = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const el = ledger.current!
    const measure = () => setCompact(el.clientWidth < 680)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const filter = toFilter(search, accountId)
  const scopedTo = accountId ?? search.accountId

  const narrow = !!(search.scope || search.accountIds)
  const list = useInfiniteQuery({
    ...transactionQueries.list(filter, narrow ? 1000 : undefined),
    refetchOnWindowFocus: !search.uncategorized,
  })
  const accountList = useQuery(queries.accounts())
  const categories = useQuery(queries.categories())
  const accounts = useMemo(
    () => new Map((accountList.data ?? []).map((a) => [a.id, a])),
    [accountList.data]
  )
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const add = onAdd ?? (() => setAdding(true))
  const importCsv = onImport ?? (() => setImporting(true))

  const rows = useMemo(
    () =>
      ledgerRows(
        list.data?.pages.flatMap((p) => p.items) ?? [],
        search,
        accounts,
        categories.data ?? []
      ),
    [list.data, search, accounts, categories.data]
  )
  const last = list.data?.pages.at(-1)
  const [queue, setQueue] = useState<Transaction[] | null>(null)
  const [deleting, setDeleting] = useState<Transaction[] | null>(null)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const filterKey = JSON.stringify([filter, search.scope, search.accountIds])
  const [selectionKey, setSelectionKey] = useState(filterKey)
  if (filterKey !== selectionKey) {
    setSelectionKey(filterKey)
    setSelected(new Set())
    setQueue(null)
    setDeleting(null)
    setEditing(null)
  }
  const picked = rows.filter((t) => selected.has(t.id))
  const clear = () => setSelected(new Set())
  const toggle = (id: number) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }
  const update = useUpdateTransactions()
  const remove = useDeleteTransactions()
  const link = useLinkTransfer()
  const busy = update.isPending || remove.isPending || link.isPending
  const categorise = (targets: Transaction[], categoryId: number) => {
    if (busy || !targets.length) return
    update.mutate(
      {
        ids: targets.map((t) => t.id),
        patch: { categoryId },
        keep: !!search.uncategorized,
      },
      {
        onSuccess: () => clear(),
        onError: (e) => toast.error(e.message || "That didn’t save."),
      }
    )
  }
  const more =
    list.hasNextPage && !list.isFetching && !list.isError && !busy && !queue
  const loadMore = () => {
    if (more) void list.fetchNextPage()
  }
  useEffect(() => {
    // A report may match nothing on this page but have matches further back.
    if (!rows.length && more) void list.fetchNextPage()
  }, [rows.length, more, list.fetchNextPage])
  const pending = search.uncategorized
    ? rows.filter((t) => t.categoryId === null && takesCategory(t, accounts))
    : []
  const localTotals = narrow || search.uncategorized
  const partial = !!localTotals && list.hasNextPage
  const count = localTotals ? rows.length : (last?.total ?? 0)
  const sums = partial
    ? []
    : localTotals
      ? ledgerSums(rows, accounts)
      : (last?.sums ?? [])
  const problem = [list, accountList, categories].find((q) => q.isError)
  const selecting = picked.length > 0
  const showBalance =
    scopedTo !== undefined &&
    runningBalance &&
    (accountId !== undefined || accounts.get(scopedTo)?.type !== "investment")
  const showAccount = scopedTo === undefined
  const editingIndex = editing ? rows.findIndex((t) => t.id === editing.id) : -1
  const next = editingIndex === -1 ? undefined : rows[editingIndex + 1]
  const rowProps = {
    rows,
    accounts,
    showBalance,
    showAccount,
    selected,
    toggle,
    dimCategorised: !!search.uncategorized,
    onOpen: (t: Transaction) => (selecting ? toggle(t.id) : setEditing(t)),
    onCategorise: (t: Transaction, id: number) => categorise([t], id),
    onDelete: (t: Transaction) => setDeleting([t]),
    loadMore,
  }
  let body
  if (problem && (!rows.length || !categories.data || !accountList.data)) {
    body = (
      <SectionError
        message="Couldn't load transactions."
        onRetry={() => void problem.refetch()}
        retrying={problem.isFetching}
      />
    )
  } else if (
    !list.data ||
    !categories.data ||
    !accountList.data ||
    (!rows.length && list.hasNextPage)
  ) {
    body = <TableSkeleton />
  } else if (!rows.length) {
    body = hasFilters(search, accountId !== undefined) ? (
      <EmptyState
        title={
          search.uncategorized
            ? "Nothing to categorise here"
            : "Nothing matches these filters"
        }
      >
        <Button variant="outline" onClick={() => setSearch({})}>
          Clear filters
        </Button>
      </EmptyState>
    ) : (
      <EmptyState title="No transactions yet">
        {accounts.size > 0 && (
          <>
            <Button onClick={add}>Add one</Button>
            <Button variant="outline" onClick={importCsv}>
              Import CSV
            </Button>
          </>
        )}
        {accountId === undefined && (
          <Button variant="outline" asChild>
            <Link to="/accounts">
              {accounts.size ? "Connect a bank" : "Add an account"}
            </Link>
          </Button>
        )}
      </EmptyState>
    )
  } else {
    body = (
      <>
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-foreground/60 py-1 text-sm tabular-nums">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {formatQuantity(count)} {count === 1 ? "entry" : "entries"}
              {partial && " loaded"}
            </span>
            {search.uncategorized &&
              !selecting &&
              (pending.length ? (
                <Button
                  size="sm"
                  className="max-md:h-9"
                  disabled={busy}
                  onClick={() => setQueue(pending)}
                >
                  Review {pending.length} <ArrowRightIcon />
                </Button>
              ) : (
                <span className="text-positive">
                  {partial ? "Page reviewed" : "Reviewed"}
                </span>
              ))}
            {!onAdd && (
              <Button size="sm" variant="ghost" onClick={add}>
                New transaction
              </Button>
            )}
            {list.isFetching && <Spinner className="size-3" />}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 text-muted-foreground">
            {sums.length > 0 && <span className="text-xs">Net</span>}
            {sums.map((s) => (
              <span key={s.currency} className="font-medium text-foreground">
                {formatMoney(s.amount, s.currency, { signed: true })}
              </span>
            ))}
          </div>
        </div>
        <div inert={busy} aria-busy={busy}>
          {compact ? (
            <PhoneList {...rowProps} />
          ) : (
            <DesktopTable {...rowProps} onSelect={setSelected} />
          )}
        </div>
        {list.isError && (
          <SectionError
            message="Couldn’t refresh the ledger."
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        )}
      </>
    )
  }
  return (
    <div ref={ledger} className="flex min-w-0 flex-col gap-3">
      <TransactionFilters
        search={search}
        onChange={setSearch}
        accountId={accountId}
      />
      <div className="min-w-0">{body}</div>
      {selecting && (
        <BulkBar
          key={filterKey}
          count={picked.length}
          disabled={busy}
          canCategorise={picked.every((t) => takesCategory(t, accounts))}
          link={linkable(picked, accounts)}
          onLink={() =>
            link.mutate([picked[0], picked[1]], { onSuccess: clear })
          }
          onCategorise={(id) => categorise(picked, id)}
          onDelete={() => setDeleting(picked)}
          onClear={clear}
        />
      )}
      {deleting && (
        <DeleteDialog
          rows={deleting}
          onCancel={() => setDeleting(null)}
          onDelete={() => {
            remove.mutate(deleting)
            clear()
          }}
        />
      )}
      {queue && (
        <Review
          queue={queue}
          accounts={accounts}
          onClose={() => setQueue(null)}
        />
      )}
      <TransactionSheet
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        transaction={editing}
        onNext={
          next && next.id !== editing?.transferId
            ? () => setEditing(next)
            : undefined
        }
      />
      {!onAdd && (
        <TransactionSheet
          open={adding}
          onOpenChange={setAdding}
          defaultAccountId={scopedTo}
        />
      )}
      {!onImport && (
        <ImportCsvDialog
          open={importing}
          onOpenChange={setImporting}
          accountId={scopedTo}
        />
      )}
    </div>
  )
}

function TableSkeleton() {
  return (
    <div aria-hidden className="flex flex-col">
      <div className="h-9 border-b" />
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="flex h-13 items-center gap-6 border-b px-2">
          <Skeleton className="h-3.5 w-12" />
          <Skeleton
            className="h-3.5"
            style={{ width: `${18 + ((i * 7) % 14)}%` }}
          />
          <Skeleton className="hidden h-3.5 w-24 md:block" />
          <Skeleton className="ml-auto h-3.5 w-16" />
        </div>
      ))}
    </div>
  )
}

type RowProps = {
  rows: Transaction[]
  accounts: Map<number, Account>
  showAccount: boolean
  showBalance: boolean
  dimCategorised: boolean
  selected: Set<number>
  toggle: (id: number) => void
  onCategorise: (t: Transaction, categoryId: number) => void
  onOpen: (t: Transaction) => void
  onDelete: (t: Transaction) => void
  loadMore: () => void
}

const ROW = 52
function DesktopTable({
  rows,
  accounts,
  showAccount,
  showBalance,
  dimCategorised,
  selected,
  onSelect,
  toggle,
  onCategorise,
  onOpen,
  onDelete,
  loadMore,
}: RowProps & { onSelect: (next: Set<number>) => void }) {
  const ref = useRef<HTMLTableElement>(null)
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const measure = () =>
      setOffset(
        (ref.current?.getBoundingClientRect().top ?? 0) + window.scrollY
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    return () => observer.disconnect()
  }, [])

  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => ROW,
    overscan: 16,
    scrollMargin: offset,
  })
  const items = virtualizer.getVirtualItems()
  const lastIndex = items.at(-1)?.index ?? 0
  useEffect(() => {
    if (lastIndex >= rows.length - 40) loadMore()
  }, [lastIndex, rows.length, loadMore])

  const selecting = rows.some((t) => selected.has(t.id))
  const allSelected = selecting && rows.every((t) => selected.has(t.id))
  const now = today()
  const before = items[0] ? items[0].start - offset : 0
  const after = items.length
    ? virtualizer.getTotalSize() - (items.at(-1)!.end - offset)
    : 0

  return (
    <div className="@container">
      <table ref={ref} className="w-full table-fixed text-sm">
        <colgroup>
          <col className="w-8" />
          <col className="w-24 @3xl:w-32" />
          <col />
          <col className="w-[23%]" />
          {showAccount && <col className="hidden w-[21%] @3xl:table-column" />}
          <col className="w-32 @3xl:w-40" />
          {showBalance && <col className="w-32 @3xl:w-36" />}
          <col className="w-9" />
        </colgroup>
        <thead className="sticky top-0 z-10 bg-background">
          <tr className="h-9 text-left text-xs text-muted-foreground [&>th]:font-normal">
            <th>
              <Checkbox
                aria-label={`Select all ${rows.length} loaded entries`}
                title={`Select all ${rows.length} loaded entries`}
                checked={
                  allSelected ? true : selecting ? "indeterminate" : false
                }
                onCheckedChange={(on) =>
                  onSelect(on ? new Set(rows.map((t) => t.id)) : new Set())
                }
              />
            </th>
            <th>Date</th>
            <th>Payee</th>
            <th>Category</th>
            {showAccount && <th className="hidden @3xl:table-cell">Account</th>}
            <th className="text-right">Amount</th>
            {showBalance && <th className="text-right">Balance</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {before > 0 && <tr style={{ height: before }} />}
          {items.map((item) => {
            const t = rows[item.index]
            const first = rows[item.index - 1]?.date !== t.date
            const pending = t.status === "pending"
            const currency = accounts.get(t.accountId)?.currency
            const name = payeeText(t) || "No payee"
            const isSelected = selected.has(t.id)
            return (
              <tr
                key={t.id}
                data-selected={isSelected}
                onClick={(e) => {
                  const el = e.target as HTMLElement
                  if (
                    !e.currentTarget.contains(el) ||
                    el.closest("button,a,input")
                  )
                    return
                  onOpen(t)
                }}
                className={cn(
                  "group h-13 cursor-pointer hover:bg-muted/60 data-[selected=true]:bg-muted",
                  first && "[&>td]:shadow-[inset_0_1px_0_var(--border)]",
                  dimCategorised &&
                    t.categoryId !== null &&
                    "text-muted-foreground"
                )}
              >
                <td>
                  <Checkbox
                    aria-label={`Select ${name}, ${formatDate(t.date)}`}
                    checked={isSelected}
                    onCheckedChange={() => toggle(t.id)}
                    className={cn(
                      !selecting &&
                        "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                    )}
                  />
                </td>
                <td className="text-muted-foreground tabular-nums">
                  <time
                    dateTime={t.date}
                    title={formatDayHeading(t.date)}
                    className={
                      first ? "flex items-baseline gap-1.5" : "sr-only"
                    }
                  >
                    <span className="font-heading text-lg font-medium tracking-tight text-foreground">
                      {t.date.slice(8)}
                    </span>
                    <span className="text-xs">
                      {t.date === now
                        ? "Today"
                        : formatMonthTick(
                            t.date,
                            t.date.slice(0, 4) !== now.slice(0, 4)
                          )}
                    </span>
                  </time>
                </td>
                <td className="pr-4">
                  <button
                    type="button"
                    className="block w-full rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onOpen(t)}
                  >
                    <TruncatedText
                      className={cn(
                        "font-medium",
                        t.transferId && !t.categoryId && "text-muted-foreground"
                      )}
                    >
                      {name}
                    </TruncatedText>
                    <TruncatedText className="text-xs text-muted-foreground empty:hidden">
                      {pending && "Pending"}
                      {pending && t.notes && " · "}
                      {t.notes}
                      {showAccount && (
                        <span className="@3xl:hidden">
                          {(pending || t.notes) && " · "}
                          {t.accountName}
                        </span>
                      )}
                    </TruncatedText>
                  </button>
                </td>
                <td className="pr-2">
                  <CategoryCell
                    t={t}
                    accounts={accounts}
                    disabled={selecting}
                    onPick={(id) => onCategorise(t, id)}
                  />
                </td>
                {showAccount && (
                  <td className="hidden text-muted-foreground @3xl:table-cell">
                    <TruncatedText>{t.accountName}</TruncatedText>
                  </td>
                )}
                <td className="text-right">
                  {currency && (
                    <Money
                      cents={t.amount}
                      currency={currency}
                      signed
                      className={cn(
                        "font-medium",
                        pending && "text-muted-foreground"
                      )}
                    />
                  )}
                </td>
                {showBalance && (
                  <td className="text-right">
                    {t.balance !== undefined && currency && (
                      <Money
                        cents={t.balance}
                        currency={currency}
                        className="text-muted-foreground"
                      />
                    )}
                  </td>
                )}
                <td className="text-right">
                  {!selecting && (
                    <RowMenu
                      onEdit={() => onOpen(t)}
                      onDelete={() => onDelete(t)}
                    />
                  )}
                </td>
              </tr>
            )
          })}
          {after > 0 && <tr style={{ height: after }} />}
        </tbody>
      </table>
    </div>
  )
}

function RowMenu({
  onEdit,
  onDelete,
}: {
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="More"
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
        >
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem onSelect={onEdit}>Edit details</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * With exactly two rows selected, whether they can be linked as one transfer:
 * the pair, or why not. Undefined for any other number of rows.
 */
function linkable(
  picked: Transaction[],
  accounts: Map<number, Account>
): { pair: [number, number] } | { why: string } | undefined {
  if (picked.length !== 2) return undefined
  const [a, b] = picked
  const problem = linkProblem(
    a,
    b,
    (id) => accounts.get(id)?.currency ?? "",
    (amount, currency) => formatMoney(amount, currency),
    () => "one of them"
  )
  return problem
    ? { why: problem.charAt(0).toUpperCase() + problem.slice(1) }
    : { pair: [a.id, b.id] }
}

function BulkBar({
  count,
  link,
  onLink,
  onCategorise,
  onDelete,
  onClear,
  canCategorise,
  disabled,
}: {
  count: number
  link: ReturnType<typeof linkable>
  onLink: () => void
  onCategorise: (categoryId: number) => void
  onDelete: () => void
  onClear: () => void
  canCategorise: boolean
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"],[role="alertdialog"]')
      )
        onClear()
    }
    window.addEventListener("keydown", escape)
    return () => window.removeEventListener("keydown", escape)
  }, [onClear])
  return (
    <div
      role="toolbar"
      aria-label="Selected transactions"
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-1/2 z-40 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 rounded-xl border bg-popover p-1 text-sm text-popover-foreground shadow-lg md:bottom-6"
    >
      <span className="px-2 tabular-nums" aria-live="polite">
        {count} selected
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button disabled={disabled} variant="ghost">
            Categorise
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          className="max-h-(--radix-popover-content-available-height) w-72 p-0"
        >
          {canCategorise ? (
            <CategoryList
              reviewing
              value={null}
              onSelect={(choice) => {
                if (choice.type !== "category") return
                setOpen(false)
                onCategorise(choice.id)
              }}
            />
          ) : (
            <p className="p-3 text-sm">
              Select only on-budget entries that take a category.
            </p>
          )}
        </PopoverContent>
      </Popover>
      {link &&
        ("pair" in link ? (
          <Button disabled={disabled} variant="ghost" onClick={onLink}>
            Link as transfer
          </Button>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="hidden md:inline-flex">
                <Button variant="ghost" disabled>
                  Link as transfer
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>{link.why}</TooltipContent>
          </Tooltip>
        ))}
      <Button
        disabled={disabled}
        variant="ghost"
        className="text-negative"
        onClick={onDelete}
      >
        Delete
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Clear selection"
        onClick={onClear}
      >
        <XIcon />
      </Button>
    </div>
  )
}

/** The phone list: days under sticky headings, payee over category, amount at the right. */
function PhoneList({
  rows,
  accounts,
  loadMore,
  onOpen,
  selected,
  toggle,
  onCategorise,
  showAccount,
  showBalance,
  dimCategorised,
}: RowProps) {
  const selecting = rows.some((t) => selected.has(t.id))
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && loadMore(),
      { rootMargin: "800px" }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [loadMore])

  const days: { date: string; rows: Transaction[] }[] = []
  for (const t of rows) {
    if (days.at(-1)?.date !== t.date) days.push({ date: t.date, rows: [] })
    days.at(-1)!.rows.push(t)
  }

  return (
    <div className="flex flex-col">
      {days.map((day) => (
        <section key={day.date}>
          <h3 className="sticky top-0 z-10 border-b bg-background py-2 text-[13px] font-medium tabular-nums">
            {formatDayHeading(day.date)}
          </h3>
          {day.rows.map((t) => {
            const currency = accounts.get(t.accountId)?.currency
            const name = payeeText(t) || "No payee"
            return (
              <div
                key={t.id}
                className={cn(
                  "flex items-center gap-2 py-1 text-sm",
                  selected.has(t.id) && "bg-muted",
                  dimCategorised &&
                    t.categoryId !== null &&
                    "text-muted-foreground"
                )}
              >
                <Checkbox
                  checked={selected.has(t.id)}
                  onCheckedChange={() => toggle(t.id)}
                  aria-label={`Select ${name}`}
                  className="relative after:absolute after:-inset-2"
                />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="flex min-h-9 w-full items-center justify-between gap-2 pt-1 text-left font-medium"
                    onClick={() => onOpen(t)}
                  >
                    <span className="truncate">{name}</span>
                    {currency && (
                      <Money cents={t.amount} signed currency={currency} />
                    )}
                  </button>
                  <div className="flex h-9 items-center justify-between gap-2 text-xs text-muted-foreground">
                    <div className="min-w-0 flex-1 [&>button]:text-[13px]">
                      <CategoryCell
                        t={t}
                        accounts={accounts}
                        disabled={selecting}
                        onPick={(id) => onCategorise(t, id)}
                      />
                    </div>
                    <button
                      type="button"
                      className="h-full max-w-1/2 truncate"
                      onClick={() => onOpen(t)}
                    >
                      {t.status === "pending" && "Pending · "}
                      {showAccount
                        ? t.accountName
                        : showBalance && t.balance !== undefined && currency
                          ? formatMoney(t.balance, currency)
                          : formatDate(t.date)}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </section>
      ))}
      <div ref={sentinel} />
    </div>
  )
}
