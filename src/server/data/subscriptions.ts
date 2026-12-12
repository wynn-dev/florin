import { and, between, eq, isNull, lt, not, notInArray, sql } from "drizzle-orm"
import { db, schema } from "../db"
import {
  normalizedName,
  suggestSubscriptions,
} from "../subscription-suggestions"
import { logChange, money } from "./changes"
import { checkCurrency, convert } from "./fx"
import { getSettings } from "./settings"
import { startingBalanceRow } from "./transactions"
import {
  InvalidInput,
  addMonths,
  checkAmount,
  checkDate,
  checkName,
  checkObject,
  found,
  today,
} from "./validate"
import type { Database } from "../db"
import { nextRenewal, subscriptionTotals } from "@/shared/recurrence"
import { cadences } from "@/shared/subscriptions"
import type {
  NewSubscription,
  Subscription,
  SubscriptionInput,
  SubscriptionPatch,
  SubscriptionSuggestion,
  Subscriptions,
} from "@/shared/subscriptions"
import type { Actor } from "@/shared/types"

const {
  subscriptions,
  dismissedSubscriptions,
  transactions,
  accounts,
  payees,
  categories,
  categoryGroups,
} = schema

type Reader = Pick<Database, "select">

type Row = typeof subscriptions.$inferSelect

function project(
  { suggestionKey, ...row }: Row,
  date: string,
  match?: SubscriptionSuggestion
): Subscription {
  const charges = match?.currency === row.currency ? match.charges : []
  // Don't forecast a charge again today after it's cleared. Keep rolling
  // from the person's anchor, even when the bank posts on a different day.
  const from =
    charges[0]?.date === date && match?.cadence === row.cadence
      ? new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10)
      : date
  return {
    ...row,
    nextRenewal: nextRenewal(row.anchor, row.cadence, from),
    source: suggestionKey === null ? "manual" : "suggested",
    accountName: match?.accountName ?? null,
    charges,
  }
}

// A single date-indexed slice, long enough for three annual charges. Don't
// use the paged ledger API: its running balances aren't needed here.
function matches(tx: Reader, date: string) {
  const history = tx
    .select({
      date: transactions.date,
      amount: transactions.amount,
      accountId: accounts.id,
      accountName: accounts.name,
      currency: accounts.currency,
      payeeId: payees.id,
      payeeName: payees.name,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .innerJoin(payees, eq(payees.id, transactions.payeeId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(categoryGroups, eq(categoryGroups.id, categories.groupId))
    .where(
      and(
        between(
          transactions.date,
          addMonths(date.slice(0, 7), -37) + "-01",
          date
        ),
        lt(transactions.amount, 0),
        eq(transactions.status, "cleared"),
        isNull(transactions.transferId),
        not(startingBalanceRow()),
        sql`coalesce(${categoryGroups.isIncome}, 0) = 0`,
        eq(accounts.closed, false),
        notInArray(accounts.type, ["investment", "loan"])
      )
    )
    .all()
  return suggestSubscriptions(history, date)
}

function available(
  tx: Reader,
  candidates: SubscriptionSuggestion[],
  tracked: Row[]
) {
  const reviewed = new Set(
    tx
      .select()
      .from(dismissedSubscriptions)
      .all()
      .map((row) => row.key)
  )
  for (const row of tracked)
    if (row.suggestionKey) reviewed.add(row.suggestionKey)
  // A manually tracked service has no bank key. Stopped ones count here too.
  const service = (s: SubscriptionInput) =>
    `${s.currency}:${normalizedName(s.name)}`
  const known = new Set(tracked.map(service))
  return candidates.filter(
    (s) => !reviewed.has(s.key) && !known.has(service(s))
  )
}

// Only estimate when every currency is covered. Convert each annual total
// once, then derive the monthly equivalent to avoid compounding rounding.
function estimate(
  totals: Subscriptions["totals"],
  currency: string,
  date: string
): Subscriptions["converted"] {
  if (totals.every((t) => t.currency === currency)) return null
  let yearly = 0
  for (const total of totals) {
    const amount = convert(total.yearly, total.currency, currency, date)
    if (amount === null) return null
    yearly += amount
  }
  if (!Number.isSafeInteger(yearly)) return null
  return { yearly, monthly: Math.round(yearly / 12), approximate: true }
}

export function getSubscriptions(): Subscriptions {
  const date = today()
  const rows = db().select().from(subscriptions).all()
  const candidates = matches(db(), date)
  const byKey = new Map(candidates.map((s) => [s.key, s]))
  const items = rows
    .map((row) =>
      project(
        row,
        date,
        row.suggestionKey ? byKey.get(row.suggestionKey) : undefined
      )
    )
    .sort((a, b) => a.nextRenewal.localeCompare(b.nextRenewal) || a.id - b.id)
  const { currency } = getSettings()
  const totals = subscriptionTotals(items.filter((s) => s.active))
  totals.sort(
    (a, b) =>
      Number(b.currency === currency) - Number(a.currency === currency) ||
      a.currency.localeCompare(b.currency)
  )
  return {
    today: date,
    subscriptions: items,
    currency,
    converted: estimate(totals, currency, date),
    totals,
    suggestions: available(db(), candidates, rows),
  }
}

function validate(input: SubscriptionInput): SubscriptionInput {
  const name = checkName(input.name)
  const currency = checkCurrency(input.currency)
  const amount = checkAmount(input.amount)
  if (amount <= 0) throw new InvalidInput("amount must be positive")
  const cadence = input.cadence
  if (!cadences.includes(cadence))
    throw new InvalidInput(`cadence must be ${cadences.join(", ")}`)
  const anchor = checkDate(input.anchor, "next renewal")
  if (
    anchor < "1000-01-01" ||
    new Date(anchor).toISOString().slice(0, 10) !== anchor
  )
    throw new InvalidInput("next renewal must be a real calendar date")
  return { name, amount, currency, cadence, anchor }
}

// Reject a write if annualising it would make the projection inexact.
function checkTotals(tx: Reader) {
  const active = tx
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.active, true))
    .all()
  if (
    subscriptionTotals(active).some(
      (total) => !Number.isSafeInteger(total.yearly)
    )
  )
    throw new InvalidInput("the yearly total is too large")
}

// Recheck the key inside the write transaction. A second tab with an old
// suggestion can't confirm it again, or track one already dismissed.
function review(tx: Reader, key: string, date: string) {
  checkName(key, "suggestion key")
  const tracked = tx.select().from(subscriptions).all()
  const suggestion = available(tx, matches(tx, date), tracked).find(
    (s) => s.key === key
  )
  if (!suggestion)
    throw new InvalidInput("this suggestion is no longer available")
  return suggestion
}

export function dismissSubscription(
  actor: Actor,
  key: string,
  dismissed = true
): void {
  checkName(key, "suggestion key")
  if (typeof dismissed !== "boolean")
    throw new InvalidInput("dismissed must be true or false")
  db().transaction((tx) => {
    let summary: string
    if (dismissed) {
      const suggestion = review(tx, key, today())
      tx.insert(dismissedSubscriptions).values({ key }).run()
      summary = `Dismissed the subscription suggestion for ${suggestion.name}`
    } else {
      const removed = tx
        .delete(dismissedSubscriptions)
        .where(eq(dismissedSubscriptions.key, key))
        .returning()
        .get()
      if (!removed) return
      summary = "Restored a subscription suggestion"
    }
    logChange(tx, actor, {
      entity: "subscription",
      action: "update",
      summary,
    })
  })
}

export function createSubscription(
  actor: Actor,
  input: NewSubscription
): Subscription {
  const values = validate(checkObject(input, "subscription"))
  const date = today()
  return db().transaction((tx) => {
    const match =
      input.suggestionKey === undefined
        ? undefined
        : review(tx, input.suggestionKey, date)
    const row = tx
      .insert(subscriptions)
      .values({ ...values, suggestionKey: match?.key })
      .returning()
      .get()
    checkTotals(tx)
    logChange(tx, actor, {
      action: "create",
      entity: "subscription",
      entityId: row.id,
      summary: `Started tracking ${row.name} at ${money(row.amount, row.currency)} ${row.cadence}`,
    })
    return project(row, date, match)
  })
}

export function updateSubscription(
  actor: Actor,
  id: number,
  patch: SubscriptionPatch
): Subscription {
  checkObject(patch, "subscription")
  if (patch.active !== undefined && typeof patch.active !== "boolean")
    throw new InvalidInput("active must be true or false")
  return db().transaction((tx) => {
    const where = eq(subscriptions.id, id)
    const old = found(
      tx.select().from(subscriptions).where(where).get(),
      `subscription ${id}`
    )
    const values = {
      ...validate({ ...old, ...patch }),
      active: patch.active ?? old.active,
    }
    const date = today()
    const match = old.suggestionKey
      ? matches(tx, date).find((s) => s.key === old.suggestionKey)
      : undefined
    if (
      Object.entries(values).every(
        ([key, value]) => old[key as keyof Row] === value
      )
    )
      return project(old, date, match)
    tx.update(subscriptions).set(values).where(where).run()
    const row = { ...old, ...values }
    checkTotals(tx)
    logChange(tx, actor, {
      action: "update",
      entity: "subscription",
      entityId: id,
      summary:
        old.active === row.active
          ? `Edited subscription ${row.name}`
          : row.active
            ? `Restored tracking for ${row.name}`
            : `Stopped tracking ${row.name}`,
    })
    return project(row, date, match)
  })
}
