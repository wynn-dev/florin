import { beforeAll, expect, test } from "vitest"
import { useTempHome } from "./setup"
import * as data from "@/server/data"
import {
  ledgerRows,
  ledgerSums,
  nextOffset,
} from "@/components/transactions/ledger"
import {
  toFilter,
  validateTransactionSearch,
} from "@/components/transactions/search"
import type { TransactionSearch } from "@/components/transactions/search"

useTempHome()
const range = { from: "2026-03-01", to: "2026-03-31" }
let checking: number
let savings: number
let groceries: number
let fund: number
beforeAll(() => {
  const cats = data.listCategoryGroups().flatMap((g) => g.categories)
  const id = (name: string) => cats.find((c) => c.name === name)!.id
  groceries = id("Groceries")
  fund = id("Emergency fund")
  data.updateCategory("person", fund, { outsideGoal: true })
  checking = data.createAccount("person", {
    name: "Checking",
    type: "checking",
    startingBalance: 83000,
    startingDate: range.from,
  }).id
  savings = data.createAccount("person", {
    name: "Savings",
    type: "savings",
  }).id
  const tracking = data.createAccount("person", {
    name: "Tracked",
    type: "investment",
    onBudget: false,
  }).id
  const foreign = data.createAccount("person", {
    name: "Dollars",
    type: "cash",
    onBudget: false,
    currency: "USD",
  }).id
  const base = { date: "2026-03-03", accountId: checking }
  data.createTransactions("person", [
    { ...base, amount: 140000, categoryId: id("Income") },
    { ...base, amount: -4200, categoryId: groceries },
    { ...base, amount: 800, categoryId: groceries },
    { ...base, amount: -500, categoryId: fund },
    { ...base, amount: -300, categoryId: null },
    { ...base, amount: -700, categoryId: fund, transferAccountId: tracking },
    { ...base, amount: -1900, transferAccountId: savings },
    { ...base, amount: -900, accountId: foreign },
    { ...base, amount: 300, accountId: savings, categoryId: null },
    { ...base, date: "2026-04-01", amount: -50, categoryId: groceries },
  ])
})

function entries(input: TransactionSearch) {
  const search = validateTransactionSearch({ ...range, ...input })
  const accounts = new Map(data.listAccounts().map((a) => [a.id, a]))
  const page = data.listTransactions(toFilter(search))
  return ledgerRows(page.items, search, accounts, data.listCategoryGroups())
}
function sum(search: TransactionSearch) {
  return entries(search).reduce((n, t) => n + t.amount, 0)
}

test("follow report and budget scopes without reclassifying refunds or transfers", () => {
  expect(-sum({ scope: "spending" })).toBe(data.spendingReport(range).total)
  expect(sum({ scope: "income" })).toBe(
    data.incomeExpenseReport(range).months[0].income
  )
  expect(-sum({ scope: "goal" })).toBe(data.goalSpending("2026-03"))
  expect(sum({ scope: "budget" })).toBe(data.getBudgetMonth("2026-03").activity)
  expect(sum({ scope: "budget", categoryIds: [fund] })).toBe(-1200)
  expect(sum({ scope: "spending", categoryIds: [groceries] })).toBe(-3400)
  expect(
    entries({ scope: "spending", uncategorized: true }).map((t) => t.amount)
  ).toEqual([300, -300])
  for (const accountIds of [undefined, [checking], [checking, savings]]) {
    expect(sum({ scope: "cash", accountIds })).toBe(
      data.cashFlowReport({ ...range, accountIds }).months[0].net
    )
  }
  expect(
    ledgerSums(entries({}), new Map(data.listAccounts().map((a) => [a.id, a])))
  ).toContainEqual({ currency: "USD", amount: -900 })
})

test("existing search fields survive a scoped link; a single account retains its balance", () => {
  const search = validateTransactionSearch({
    accountIds: `${checking},${savings}`,
    categoryIds: "3,4",
    search: 42.1,
    payeeId: 3,
    change: 7,
    scope: "spending",
    ...range,
  })
  expect(search.accountIds).toEqual([checking, savings])
  expect(toFilter(search)).toMatchObject({
    categoryIds: [3, 4],
    search: "42.1",
    payeeId: 3,
    change: 7,
    ...range,
  })
  expect(entries({ accountIds: [checking] })[0].balance).toBeDefined()
  expect(
    validateTransactionSearch({ scope: "constructor" }).scope
  ).toBeUndefined()
})

test("a page of kept review rows doesn't skip the server's next match", () => {
  const page = data.listTransactions({ uncategorized: true, limit: 1 })
  expect(nextOffset(page, [page], 0, true)).toBe(1)
  page.items[0].categoryId = groceries
  expect(nextOffset(page, [page], 0, true)).toBe(0)
  const end = { ...page, total: 1 }
  expect(nextOffset(end, [page, end], 0, true)).toBeUndefined()
})
