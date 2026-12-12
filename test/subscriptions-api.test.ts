import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, test, vi } from "vitest"
import { useTempHome } from "./setup"
import * as data from "@/server/data"
import { closeDatabase, db, openDatabase, schema } from "@/server/db"
import { respond } from "@/server/http"
import { seedDemo } from "@/server/seed"
import type { SubscriptionInput } from "@/shared/subscriptions"

const plan: SubscriptionInput = {
  name: "News",
  amount: 999,
  currency: "EUR",
  cadence: "monthly",
  anchor: "2027-01-31",
}

afterEach(() => vi.useRealTimers())

describe("tracking without any ledger history", () => {
  useTempHome()

  test("the anchor survives February, edits, a restart, stop and restore", () => {
    data.updateSettings("person", { timeZone: "America/New_York" })
    vi.setSystemTime(new Date("2027-03-01T03:00:00Z"))
    expect(data.getSubscriptions()).toEqual({
      today: "2027-02-28",
      currency: "EUR",
      subscriptions: [],
      suggestions: [],
      totals: [],
    })
    const sub = data.createSubscription("person", plan)
    expect(sub.nextRenewal).toBe("2027-02-28")
    data.updateSubscription("person", sub.id, { amount: 1199, name: "Daily" })
    data.createSubscription("person", {
      ...plan,
      name: "Video",
      currency: "JPY",
      cadence: "yearly",
      amount: 9800,
    })
    closeDatabase()
    vi.setSystemTime(new Date("2027-03-01T06:00:00Z"))
    const result = data.getSubscriptions()
    expect(result.subscriptions[0]).toEqual({
      ...sub,
      amount: 1199,
      name: "Daily",
      nextRenewal: "2027-03-31",
    })
    expect(result.totals).toEqual([
      {
        currency: "EUR",
        monthly: 1199,
        yearly: 14388,
        converted: { monthly: 1199, yearly: 14388 },
      },
      { currency: "JPY", monthly: 817, yearly: 9800, converted: null },
    ])
    data.saveFxRates(null, [{ currency: "JPY", rate: 200, date: "2027-02-27" }])
    data.updateSubscription("person", sub.id, { active: false })
    closeDatabase()
    expect(data.getSubscriptions().totals).toEqual([
      {
        currency: "JPY",
        monthly: 817,
        yearly: 9800,
        converted: { monthly: 408, yearly: 4900 },
      },
    ])
    data.updateSubscription("person", sub.id, {
      cadence: "quarterly",
      currency: "USD",
      anchor: "2027-02-01",
    })
    expect(
      data.updateSubscription("person", sub.id, { active: true })
    ).toMatchObject({
      anchor: "2027-02-01",
      nextRenewal: "2027-05-01",
      active: true,
    })
    // JPY has a rate and USD has none: each total keeps its own amounts and
    // only the one with a rate is converted, so nothing is summed falsely.
    const partial = data.getSubscriptions().totals
    expect(partial).toHaveLength(2)
    expect(partial).toContainEqual({
      currency: "JPY",
      monthly: 817,
      yearly: 9800,
      converted: { monthly: 408, yearly: 4900 },
    })
    expect(partial).toContainEqual({
      currency: "USD",
      monthly: 400,
      yearly: 4796,
      converted: null,
    })
    expect(data.listTransactions().total).toBe(0)
    expect(
      data.listActivityEntries({ kind: "settings" }).items[0].summary
    ).toMatch(/restored.*Daily/i)
  })
})

describe("input validation", () => {
  useTempHome()

  test("bad requests leave no stored rows or activity", async () => {
    for (const invalid of [
      { name: "   " },
      { amount: 0 },
      { amount: -1 },
      { amount: 1.5 },
      { amount: Number.MAX_SAFE_INTEGER },
      { currency: "usd" },
      { cadence: "someday" },
      { anchor: "2027-02-29" },
      { anchor: "March" },
      { suggestionKey: "unknown" },
    ]) {
      const response = await respond(() =>
        data.createSubscription("person", {
          ...plan,
          ...invalid,
        } as SubscriptionInput)
      )
      expect(response.status).toBe(400)
    }
    expect(data.getSubscriptions().subscriptions).toHaveLength(0)
    expect(data.listActivity().total).toBe(0)
    const { id } = data.createSubscription("person", plan)
    expect(() =>
      data.updateSubscription("person", id, { active: "false" as never })
    ).toThrow(data.InvalidInput)
    expect(() => data.updateSubscription("person", id, { amount: 0 })).toThrow(
      data.InvalidInput
    )
    expect(
      (
        await respond(() =>
          data.updateSubscription("person", id + 1, { active: false })
        )
      ).status
    ).toBe(404)
    data.updateSubscription("person", id, { ...plan, active: true })
    expect(data.listActivity().total).toBe(1)
  })
})

// Snapshot the real reports as well as the underlying transactions.
function ledger() {
  return {
    csv: data.transactionsCsv(),
    accounts: data.listAccounts(),
    categories: data.listCategoryGroups(),
    spending: data.spendingByCategory(),
    budget: data.getBudgetMonth(data.thisMonth()),
    worth: data.netWorth(),
  }
}

describe("subscription review on an existing budget", () => {
  const home = useTempHome()

  test("upgrade, review, reload and export leave the ledger alone", () => {
    vi.setSystemTime(new Date("2027-03-19T12:00:00Z"))
    seedDemo()
    const before = ledger()
    // Reopen the populated fixture at the schema immediately before subscriptions.
    db().$client.exec(`
      DROP TABLE subscriptions;
      DROP TABLE dismissed_subscriptions;
      DELETE FROM __drizzle_migrations WHERE name = '20261212105330_subscriptions';
    `)
    closeDatabase()
    const initial = data.getSubscriptions()
    expect(initial.totals).toEqual([])
    const music = initial.suggestions.find((s) => s.name === "Spotify")!
    const film = initial.suggestions.find((s) => s.name === "Netflix")!
    expect(music).toMatchObject({
      amount: 1199,
      currency: "EUR",
      accountName: "Credit card",
      cadence: "monthly",
    })
    expect(music.charges).toContainEqual({ date: "2027-03-04", amount: 1199 })
    // A failed save must not consume the suggestion.
    const confirm = { ...music, suggestionKey: music.key, name: "My music" }
    expect(() =>
      data.createSubscription("person", {
        ...confirm,
        amount: Number.MAX_SAFE_INTEGER,
      })
    ).toThrow(data.InvalidInput)
    const sub = data.createSubscription("person", confirm)
    expect(sub.charges).toEqual(music.charges)
    data.dismissSubscription("person", film.key)
    data.dismissSubscription("person", film.key, false)
    expect(data.getSubscriptions().suggestions).toContainEqual(film)
    data.dismissSubscription("person", film.key)
    expect(() => data.createSubscription("person", confirm)).toThrow(
      data.InvalidInput
    )
    expect(() =>
      data.createSubscription("person", { ...film, suggestionKey: film.key })
    ).toThrow(data.InvalidInput)
    expect(data.getSubscriptions().totals).toEqual([
      {
        currency: "EUR",
        monthly: 1199,
        yearly: 14388,
        converted: { monthly: 1199, yearly: 14388 },
      },
    ])
    data.updateSubscription("person", sub.id, { active: false, name: "Songs" })
    closeDatabase()
    expect(ledger()).toEqual(before)
    const copy = join(home.dir, "copy.db")
    writeFileSync(copy, data.databaseCopy())
    const exported = openDatabase(copy)
    try {
      expect(exported.select().from(schema.subscriptions).all()).toMatchObject([
        { name: "Songs", active: false },
      ])
      expect(
        exported.select().from(schema.dismissedSubscriptions).all()
      ).toEqual([{ key: film.key }])
    } finally {
      exported.$client.close()
    }
    vi.setSystemTime(new Date("2027-04-04T12:00:00Z"))
    const card = data.listAccounts().find((a) => a.name === "Credit card")!
    data.importTransactions("bank-sync:Demo", card.id, [
      { date: "2027-04-04", payee: "Spotify", amount: -1199 },
      { date: "2027-04-11", payee: "Netflix", amount: -1399 },
    ])
    closeDatabase()
    const [posted] = data.getSubscriptions().subscriptions
    expect(posted.charges[0]).toEqual({ date: "2027-04-04", amount: 1199 })
    expect(posted.nextRenewal).toBe("2027-05-04")
    vi.setSystemTime(new Date("2027-04-19T12:00:00Z"))
    const next = data.getSubscriptions()
    expect(next.subscriptions).toHaveLength(1)
    expect(next.totals).toEqual([])
    expect(next.suggestions.map((s) => s.name)).not.toContain("Spotify")
    expect(next.suggestions.map((s) => s.name)).not.toContain("Netflix")
  })
})

describe("local evidence", () => {
  useTempHome()

  test("finds uncategorized foreign charges, not pending, income, closed accounts or a manual duplicate", () => {
    vi.setSystemTime(new Date("2027-04-19T12:00:00Z"))
    const card = data.createAccount("person", {
      name: "Card",
      type: "credit",
      currency: "USD",
    })
    const closed = data.createAccount("person", {
      name: "Old",
      type: "checking",
    })
    const income = data.listCategoryGroups().find((group) => group.isIncome)!
      .categories[0]
    for (const month of ["01", "02", "03", "04"]) {
      const charge = {
        date: `2027-${month}-03`,
        amount: -999,
        accountId: card.id,
      }
      data.createTransactions("person", [
        { ...charge, payeeName: "News" },
        { ...charge, payeeName: "Old plan", accountId: closed.id },
        { ...charge, payeeName: "Pending", status: "pending" },
        { ...charge, payeeName: "Income", categoryId: income.id },
      ])
    }
    data.updateAccount("person", closed.id, { closed: true })
    expect(data.getSubscriptions().suggestions).toMatchObject([
      { name: "News", amount: 999, currency: "USD" },
    ])
    const manual = data.createSubscription("person", {
      ...plan,
      name: "news",
      currency: "USD",
      anchor: "2027-05-03",
    })
    expect(data.getSubscriptions().suggestions).toEqual([])
    data.updateSubscription("person", manual.id, { active: false })
    expect(data.getSubscriptions().suggestions).toEqual([])
  })
})
