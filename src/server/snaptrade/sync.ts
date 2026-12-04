// Syncing one brokerage account through SnapTrade into a florin investment
// account (provider "snaptrade", externalId = SnapTrade's account id). The
// keys live in config.json (secrets.ts). The daily job ("snaptrade", in
// job-list.ts) and Sync now both run syncSnapTrade through the job runner,
// so the last success and error are the job's. A sync replaces the
// holdings, records the day's value and brings in new transactions through
// importTransactions (rules, duplicate-skipping, transfers on arrival), in
// one database transaction and one Activity entry. Rows already brought in
// from Schwab's files take SnapTrade's id instead of coming in twice.
import { and, eq, inArray, like, ne, sql } from "drizzle-orm"
import { db, schema } from "../db"
import { getJob, runJobNow } from "../jobs"
import { deleteSecret, getSecret, secretInfo, setSecret } from "../secrets"
import {
  MAX_DAYS,
  addDays,
  createAccount,
  getAccount,
  importTransactions,
  inBatch,
  linkAccount,
  pairOneToOne,
  replaceHoldings,
  setAccountValue,
} from "../data"
import { InvalidInput, checkObject, today } from "../data/validate"
import { adoptLegs } from "../schwab"
import { SCHWAB_ID_PREFIX } from "@/shared/schwab"
import {
  RELINK,
  SnapTradeError,
  getBalances,
  getPositions,
  getTransactions,
  listAccounts,
  listConnections,
} from "./client"
import {
  SNAPTRADE_ID_PREFIX,
  readHoldings,
  readTransactions,
  readValue,
} from "./map"
import type { RawAccount, RawConnection } from "./client"
import type { SnapTradeRow } from "./map"
import type { Account, Actor } from "@/shared/types"
import type {
  SnapTradeAccount,
  SnapTradeConnect,
  SnapTradeKeys,
  SnapTradeStatus,
} from "@/shared/snaptrade"

export const SNAPTRADE_JOB = "snaptrade"
export const SNAPTRADE_EVERY_MS = 24 * 60 * 60 * 1000
export const KEYS_KEY = "snaptrade.keys"
/** Days of overlap with the newest transaction florin has, so late postings are caught. */
const OVERLAP_DAYS = 30

const { accounts, accountValues, transactions } = schema

function savedKeys(): SnapTradeKeys | null {
  const saved = getSecret(KEYS_KEY)
  return saved ? (JSON.parse(saved) as SnapTradeKeys) : null
}

function linkedAccount(): Account | null {
  const row = db()
    .select({ id: accounts.id })
    .from(accounts)
    .where(eq(accounts.provider, "snaptrade"))
    .get()
  return row ? getAccount(row.id) : null
}

export function getSnapTradeStatus(): SnapTradeStatus {
  const keys = secretInfo(KEYS_KEY)
  const account = linkedAccount()
  const latest = account
    ? db()
        .select({ date: accountValues.date, value: accountValues.value })
        .from(accountValues)
        .where(eq(accountValues.accountId, account.id))
        .orderBy(sql`${accountValues.date} desc`)
        .get()
    : undefined
  const job = getJob(SNAPTRADE_JOB)
  return {
    configured: keys.set && account !== null,
    keys,
    account: account && {
      id: account.id,
      name: account.name,
      currency: account.currency,
      value: latest?.value ?? null,
      asOf: latest?.date ?? null,
    },
    lastSyncAt: job.lastSuccessAt,
    lastError: job.lastError,
    running: job.running,
  }
}

function checkKeys(input: Partial<SnapTradeKeys>): SnapTradeKeys | null {
  const clientId =
    typeof input.clientId === "string" ? input.clientId.trim() : ""
  const consumerKey =
    typeof input.consumerKey === "string" ? input.consumerKey.trim() : ""
  if (!clientId && !consumerKey) return null
  if (!/^[\w-]{4,100}$/.test(clientId))
    throw new InvalidInput(
      "The Client ID is the short code on SnapTrade's API Key page. Copy it again."
    )
  if (!/^[\w+/=-]{16,200}$/.test(consumerKey))
    throw new InvalidInput(
      "The Consumer Key is the long code on SnapTrade's API Key page. Copy it again."
    )
  return { clientId, consumerKey }
}

function keysFrom(input: unknown): SnapTradeKeys {
  checkObject(input, "the body")
  const keys = checkKeys(input as Partial<SnapTradeKeys>) ?? savedKeys()
  if (!keys)
    throw new InvalidInput(
      "Paste the Client ID and Consumer Key from SnapTrade's API Key page."
    )
  return keys
}

/** "Schwab", from the connection an account belongs to. */
function brokerName(connection: RawConnection | undefined): string {
  return (
    connection?.brokerage?.display_name?.trim() ||
    connection?.brokerage?.name?.trim() ||
    "the brokerage"
  )
}

async function remoteAccounts(
  keys: SnapTradeKeys
): Promise<
  { account: RawAccount; broker: string; connection?: RawConnection }[]
> {
  const [list, connections] = await Promise.all([
    listAccounts(keys),
    listConnections(keys),
  ])
  return list
    .filter((a) => !a.kind || a.kind === "investment")
    .map((account) => {
      const connection = connections.find((c) => c.id === account.connection_id)
      return { account, connection, broker: brokerName(connection) }
    })
}

/** The investment accounts SnapTrade holds for these keys (or the saved ones), to pick one. */
export async function listSnapTradeAccounts(
  input: unknown
): Promise<SnapTradeAccount[]> {
  const found = await remoteAccounts(keysFrom(input))
  return found.map(({ account, broker }) => ({
    id: account.id,
    name: [
      broker,
      account.display_name?.trim() || account.masked_account_number || "",
    ]
      .filter(Boolean)
      .join(" · "),
    currency: account.net_value?.currency ?? null,
  }))
}

/**
 * Keeps the keys (checked with SnapTrade first), links SnapTrade's account
 * to the chosen florin investment account (or a new one), and syncs it.
 * Nothing is kept when the keys or the account don't check out.
 */
export async function connectSnapTrade(
  actor: Actor,
  input: SnapTradeConnect
): Promise<SnapTradeStatus> {
  const keys = keysFrom(input)
  const fresh = checkKeys(input)
  if (typeof input.snaptradeAccountId !== "string")
    throw new InvalidInput("Pick SnapTrade's account to sync.")
  const found = (await remoteAccounts(keys)).find(
    (r) => r.account.id === input.snaptradeAccountId
  )
  if (!found)
    throw new InvalidInput(
      "SnapTrade has no such account for these keys. Pick one from the list."
    )
  const currency =
    found.account.net_value?.currency ??
    (await getBalances(keys, found.account.id)).net_value?.currency
  if (!currency)
    throw new SnapTradeError(
      "SnapTrade doesn't say which currency the account is in. Try again later."
    )

  let target: Account | null = null
  if (input.accountId !== null && input.accountId !== undefined) {
    target = getAccount(Number(input.accountId))
    if (target.type !== "investment")
      throw new InvalidInput(
        `${target.name} isn't an investment account. Pick an investment account, or create one.`
      )
    if (target.currency !== currency)
      throw new InvalidInput(
        `${found.broker}'s account is in ${currency} and ${target.name} is in ${target.currency}. Pick a ${currency} investment account, or create one.`
      )
    if (target.provider && target.provider !== "snaptrade")
      throw new InvalidInput(
        `${target.name} is kept up to date by another connection. Pick another account, or create one.`
      )
  }

  if (fresh) setSecret(KEYS_KEY, JSON.stringify(fresh))
  for (const other of db()
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(eq(accounts.provider, "snaptrade"), ne(accounts.id, target?.id ?? 0))
    )
    .all())
    linkAccount(actor, other.id, { provider: null, externalId: null })
  target ??= createAccount(actor, {
    name: found.broker === "the brokerage" ? "Brokerage" : found.broker,
    type: "investment",
    currency,
    onBudget: false,
  })
  linkAccount(actor, target.id, {
    provider: "snaptrade",
    externalId: found.account.id,
  })
  await runJobNow(SNAPTRADE_JOB)
  return getSnapTradeStatus()
}

/** Forgets the keys. The account and its history stay, kept by hand from now on. */
export function disconnectSnapTrade(actor: Actor): SnapTradeStatus {
  deleteSecret(KEYS_KEY)
  const account = linkedAccount()
  if (account)
    linkAccount(actor, account.id, { provider: null, externalId: null })
  return getSnapTradeStatus()
}

/** Sync now: runs the job and answers the status once it's done (its error, if any, is in lastError). */
export async function syncSnapTradeNow(): Promise<SnapTradeStatus> {
  await runJobNow(SNAPTRADE_JOB)
  return getSnapTradeStatus()
}

/** The job: syncs the linked account; does nothing until one is connected. */
export async function syncSnapTrade(): Promise<void> {
  const keys = savedKeys()
  const account = linkedAccount()
  if (!keys || !account?.externalId) return
  const found = (await remoteAccounts(keys)).find(
    (r) => r.account.id === account.externalId
  )
  if (!found)
    throw new SnapTradeError(
      `SnapTrade no longer has the brokerage account behind ${account.name}. ${RELINK}`
    )
  const { broker, connection } = found
  if (
    connection?.disabled ||
    found.account.status === "unavailable" ||
    found.account.status === "closed"
  )
    throw new SnapTradeError(
      `SnapTrade's link to ${broker} is broken, so ${account.name} isn't up to date. ${RELINK}`
    )

  const newest = db()
    .select({ date: sql<string | null>`max(${transactions.date})` })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, account.id),
        like(transactions.importedId, `${SNAPTRADE_ID_PREFIX}%`)
      )
    )
    .get()?.date
  const id = found.account.id
  // One at a time: SnapTrade allows a few requests a minute per account.
  const balances = await getBalances(keys, id)
  const positions = await getPositions(keys, id)
  const activities = await getTransactions(
    keys,
    id,
    newest ? addDays(newest, -OVERLAP_DAYS) : undefined
  )

  const day = today()
  const holdings = readHoldings(positions, balances, account.currency, day)
  const value = readValue(balances, account.currency, day)
  const rows = readTransactions(activities, account.currency)
  const actor: Actor = `bank-sync:${broker.slice(0, 80)}`
  inBatch(() =>
    db().transaction((tx) => {
      replaceHoldings(actor, account.id, holdings)
      if (value) setAccountValue(actor, account.id, value.date, value.value)
      adoptFileRows(tx, account.id, rows)
      adoptLegs(tx, actor, account, rows, broker)
      importTransactions(actor, account.id, rows)
    })
  )
}

type Tx = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0]

/**
 * Rows that came in from Schwab's files before the account was connected
 * take the id of SnapTrade's matching row, so importTransactions skips it
 * and the person's edits stay. A match has the same amount within a few
 * days; a row without money (a split, a journal of shares) the same symbol,
 * as the two word its kind differently ("Stock Split" in the file, "Split"
 * from SnapTrade). Rows pair one to one: as many pairs as can be made, then
 * the same payee text, then the same shares, then the closest dates.
 */
function adoptFileRows(tx: Tx, accountId: number, rows: SnapTradeRow[]) {
  const files = tx
    .select({
      id: transactions.id,
      date: transactions.date,
      amount: transactions.amount,
      payee: transactions.importedPayee,
      notes: transactions.notes,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        like(transactions.importedId, `${SCHWAB_ID_PREFIX}%`)
      )
    )
    .all()
  if (!files.length) return
  const ids = rows.map((r) => r.importedId)
  const known = new Set<string>()
  for (let i = 0; i < ids.length; i += 500)
    tx.select({ id: transactions.importedId })
      .from(transactions)
      .where(
        and(
          eq(transactions.accountId, accountId),
          inArray(transactions.importedId, ids.slice(i, i + 500))
        )
      )
      .all()
      .forEach((r) => known.add(r.id!))
  const fresh = rows.filter((r) => !known.has(r.importedId))
  const day = (d: string) => Date.parse(d) / 86_400_000
  // A row without money is named for its kind and then its symbol on both
  // sides ("Stock Split ABCD" in the file, "Split ABCD" from SnapTrade),
  // and the person can't edit that name; its notes begin with the shares
  // ("30 ABCD · …"), but those they can.
  const symbol = (payee: string | null | undefined) =>
    (payee ?? "").trim().split(/\s+/).pop() ?? ""
  const shares = (notes: string | null | undefined) =>
    (notes ?? "").split(" · ")[0]
  const pairs = pairOneToOne(fresh, files, (row, f) => {
    if (f.amount !== row.amount) return null
    const days = Math.abs(day(f.date) - day(row.date))
    if (days > MAX_DAYS) return null
    const samePayee = f.payee === row.payee
    if (row.amount === 0 && !samePayee && symbol(f.payee) !== symbol(row.payee))
      return null
    const sameShares = row.amount !== 0 || shares(f.notes) === shares(row.notes)
    return [samePayee ? 0 : 1, sameShares ? 0 : 1, days]
  })
  for (const [r, f] of pairs)
    tx.update(transactions)
      .set({ importedId: fresh[r].importedId })
      .where(eq(transactions.id, files[f].id))
      .run()
}
