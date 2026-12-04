// The SnapTrade connector against a fake SnapTrade with made-up numbers:
// signed requests with only the Personal key, connecting into a new or an
// existing investment account, the daily sync's holdings, value and
// transactions, rows from Schwab's files not coming in twice, a broken link
// in plain words, and disconnecting.
import { readFileSync } from "node:fs"
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"
import { useTempHome } from "../setup"
import {
  FAKE_ACCOUNT,
  FAKE_CLIENT_ID,
  FAKE_CONSUMER_KEY,
  sampleActivities,
  startFakeSnapTrade,
} from "./fake-snaptrade"
import type { FakeSnapTrade } from "./fake-snaptrade"
import * as data from "@/server/data"
import { configPath } from "@/server/config"
import { importSchwabFiles } from "@/server/schwab"
import {
  SnapTradeError,
  connectSnapTrade,
  disconnectSnapTrade,
  getSnapTradeStatus,
  listSnapTradeAccounts,
  syncSnapTradeNow,
} from "@/server/snaptrade"
import "@/server/job-list"

const home = useTempHome()

const keys = { clientId: FAKE_CLIENT_ID, consumerKey: FAKE_CONSUMER_KEY }
let fake: FakeSnapTrade

beforeAll(async () => {
  fake = await startFakeSnapTrade()
  process.env.FLORIN_SNAPTRADE_URL = fake.url
})
afterAll(async () => {
  delete process.env.FLORIN_SNAPTRADE_URL
  await fake.close()
})
beforeEach(() => {
  fake.calls.length = 0
  fake.disabled = false
  fake.failWith = null
  fake.activities = sampleActivities()
  fake.pageSize = 1000
})

const rows = (accountId: number) =>
  data
    .listTransactions({ accountId, limit: 1000 })
    .items.map((t) => ({
      date: t.date,
      amount: t.amount,
      payee: t.payeeName,
      notes: t.notes,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount)

describe("the SnapTrade connector", () => {
  test("lists the investment accounts with only the Personal key, signed", async () => {
    expect(await listSnapTradeAccounts(keys)).toEqual([
      {
        id: FAKE_ACCOUNT,
        name: "Schwab · Individual ****0001",
        currency: "USD",
      },
    ])
    expect(fake.calls.length).toBeGreaterThan(0)
    for (const call of fake.calls) {
      expect(call.params.clientId).toBe("set")
      expect(call.params.timestamp).toMatch(/^\d{10}$/)
      expect(call.params).not.toHaveProperty("userId")
      expect(call.params).not.toHaveProperty("userSecret")
    }
  })

  test("refuses a wrong key in plain words, keeping nothing", async () => {
    const error = await listSnapTradeAccounts({
      ...keys,
      consumerKey: "wrongConsumerKey0123456789",
    }).catch((e) => e)
    expect(error).toBeInstanceOf(SnapTradeError)
    expect(error.message).toMatch(/^SnapTrade doesn't accept these keys\./)
    expect(error.message).not.toContain(FAKE_CLIENT_ID)
    await expect(
      listSnapTradeAccounts({ ...keys, clientId: "PERS-OTHER" })
    ).rejects.toThrow("doesn't accept these keys")
    await expect(listSnapTradeAccounts({})).rejects.toThrow(
      "Paste the Client ID and Consumer Key"
    )
    expect(getSnapTradeStatus().keys.set).toBe(false)
  })

  test("refuses an account in another currency, or owned by another connection", async () => {
    const eur = data.createAccount("person", {
      name: "Euro broker",
      type: "investment",
      currency: "EUR",
      onBudget: false,
    }).id
    await expect(
      connectSnapTrade("person", {
        ...keys,
        snaptradeAccountId: FAKE_ACCOUNT,
        accountId: eur,
      })
    ).rejects.toThrow(
      "Schwab's account is in USD and Euro broker is in EUR. Pick a USD investment account, or create one."
    )
    await expect(
      connectSnapTrade("person", {
        ...keys,
        snaptradeAccountId: "not-there",
        accountId: null,
      })
    ).rejects.toThrow("SnapTrade has no such account")
    expect(getSnapTradeStatus().keys.set).toBe(false)
    data.deleteAccount("person", eur)
  })

  test("connects into a new account and syncs holdings, value and transactions", async () => {
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: null,
    })
    expect(status).toMatchObject({
      configured: true,
      keys: { set: true },
      account: { name: "Schwab", currency: "USD", value: 400000 },
      lastError: null,
      running: false,
    })
    expect(status.account?.asOf).toBe("2026-12-03")
    expect(status.lastSyncAt).not.toBeNull()
    // The keys are in config.json, never in what the API answers.
    expect(JSON.stringify(status)).not.toContain(FAKE_CONSUMER_KEY)
    expect(JSON.stringify(status)).not.toContain(FAKE_CLIENT_ID)
    expect(readFileSync(configPath(), "utf8")).toContain(FAKE_CONSUMER_KEY)
    expect(configPath().startsWith(home.dir)).toBe(true)

    const account = data.getAccount(status.account!.id)
    expect(account).toMatchObject({
      type: "investment",
      onBudget: false,
      provider: "snaptrade",
      externalId: FAKE_ACCOUNT,
      balance: 400000,
    })
    expect(
      data.listHoldings(account.id).map((h) => ({
        symbol: h.symbol,
        assetClass: h.assetClass,
        value: h.value,
        costBasis: h.costBasis,
        unrealizedPnl: h.unrealizedPnl,
      }))
    ).toEqual([
      {
        symbol: "VTI",
        assetClass: "etf",
        value: 250000,
        costBasis: 200000,
        unrealizedPnl: 50000,
      },
      {
        symbol: "VXUS",
        assetClass: "etf",
        value: 121000,
        costBasis: 110000,
        unrealizedPnl: 11000,
      },
      // The sweep fund is in the cash already, so it isn't a holding too.
      {
        symbol: "USD",
        assetClass: "cash",
        value: 29000,
        costBasis: null,
        unrealizedPnl: null,
      },
    ])
    expect(rows(account.id)).toEqual([
      {
        date: "2026-11-17",
        amount: 2840,
        payee: "VTI dividend",
        notes: "Qualified Dividend",
      },
      {
        date: "2026-11-18",
        amount: -426,
        payee: "VTI withholding tax",
        notes: "NRA Tax Adj",
      },
      {
        date: "2026-11-20",
        amount: 500000,
        payee: "Deposit",
        notes: "Contribution",
      },
      {
        date: "2026-11-25",
        amount: -280120,
        payee: "Bought 10 VTI",
        notes: "10 × US$280.12",
      },
      {
        date: "2026-11-30",
        amount: 137,
        payee: "Interest",
        notes: "SCHWAB1 INT 11/01-11/30",
      },
      {
        date: "2026-12-01",
        amount: 60435,
        payee: "Sold 10 VXUS",
        notes: "10 × US$60.50 · fee US$0.65",
      },
      {
        date: "2026-12-02",
        amount: -25000,
        payee: "Withdrawal",
        notes: "Withdrawal",
      },
      { date: "2026-12-02", amount: -1500, payee: "Fees", notes: "WIRE FEE" },
      {
        date: "2026-12-02",
        amount: 0,
        payee: "Split ABCD",
        notes: "3 ABCD · Stock split",
      },
    ])
    const activity = data.listActivity({ limit: 1 }).items[0]
    expect(activity.actor).toBe("bank-sync:Schwab")
  })

  test("a later sync asks only for recent transactions and adds only new ones", async () => {
    const id = getSnapTradeStatus().account!.id
    const before = rows(id).length
    fake.pageSize = 2
    fake.activities.push({
      transaction_id: "t-div-vxus",
      type: "DIVIDEND",
      date: "2026-12-03T00:00:00Z",
      description: "Qualified Dividend",
      instrument: { kind: "etf", symbol: "VXUS" },
      priced_in: { kind: "cash", code: "USD" },
      amount: "12.34",
      price: null,
      units: "0",
      fee: "0",
    })
    const status = await syncSnapTradeNow()
    expect(status.lastError).toBeNull()
    expect(rows(id)).toHaveLength(before + 1)
    expect(rows(id).at(-1)).toMatchObject({ payee: "VXUS dividend" })
    const asked = fake.calls.filter((c) => c.path.endsWith("/transactions"))
    expect(asked[0].params.startDate).toBe("2026-11-02")
    expect(asked.length).toBeGreaterThan(1)
  })

  test("a broken link to Schwab says so in plain words and changes nothing", async () => {
    const id = getSnapTradeStatus().account!.id
    const before = rows(id).length
    fake.disabled = true
    fake.activities.push({
      ...sampleActivities()[4],
      transaction_id: "t-new",
      date: "2026-12-03T00:00:00Z",
    })
    const status = await syncSnapTradeNow()
    expect(status.lastError).toBe(
      "SnapTrade's link to Schwab is broken, so Schwab isn't up to date. Open SnapTrade's dashboard, go to Connections and reconnect the brokerage; florin syncs again on its own once it's fixed."
    )
    expect(rows(id)).toHaveLength(before)
    fake.disabled = false
    fake.failWith = 503
    expect((await syncSnapTradeNow()).lastError).toMatch(/busy right now/)
    fake.failWith = null
    expect((await syncSnapTradeNow()).lastError).toBeNull()
    expect(rows(id)).toHaveLength(before + 1)
  })

  test("disconnecting forgets the keys and keeps the account by hand", () => {
    const id = getSnapTradeStatus().account!.id
    const status = disconnectSnapTrade("person")
    expect(status).toMatchObject({
      configured: false,
      keys: { set: false },
      account: null,
    })
    expect(readFileSync(configPath(), "utf8")).not.toContain(FAKE_CONSUMER_KEY)
    const account = data.getAccount(id)
    expect(account.provider).toBeNull()
    expect(rows(id).length).toBeGreaterThan(0)
    data.deleteAccount("person", id)
  })

  test("connecting an account filled from Schwab's files doesn't bring its rows in twice", async () => {
    const schwab = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", schwab, {
      transactions: readFileSync(
        new URL("../fixtures/schwab/transactions.csv", import.meta.url),
        "utf8"
      ),
    })
    const fromFile = rows(schwab)
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: schwab,
    })
    expect(status.lastError).toBeNull()
    expect(status.account?.id).toBe(schwab)
    const after = rows(schwab)
    // The file's buy, deposit, dividend and tax stay as they were; only
    // SnapTrade's other rows are new.
    expect(after).toHaveLength(fromFile.length + 5)
    for (const payee of [
      "Bought 10 VTI",
      "VTI dividend",
      "VTI withholding tax",
      "Deposit",
    ])
      expect(after.filter((r) => r.payee === payee)).toEqual(
        fromFile.filter((r) => r.payee === payee)
      )
    // A second sync finds them all known.
    await syncSnapTradeNow()
    expect(rows(schwab)).toHaveLength(after.length)
  })

  test("equal deposits from Schwab's file and SnapTrade pair one to one, days apart", async () => {
    const id = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", id, {
      transactions: [
        `"Transactions  for account Individual ...999 as of 11/30/2026 09:41 PM ET"`,
        `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`,
        `"11/04/2026","MoneyLink Transfer","","Tfr EXAMPLE BANK, A HOLDER","","","","$100.00"`,
        `"11/01/2026","MoneyLink Transfer","","Tfr EXAMPLE BANK, A HOLDER","","","","$100.00"`,
        `Transactions Total,"","","","","","","$200.00"`,
      ].join("\n"),
    })
    const deposit = (transaction_id: string, date: string) => ({
      transaction_id,
      type: "CONTRIBUTION",
      date,
      description: "Tfr EXAMPLE BANK, A HOLDER",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount: "100",
      price: null,
      units: "0",
      fee: "0",
    })
    // SnapTrade dates each two days after the file.
    fake.activities = [
      deposit("t-dep-1", "2026-11-03T00:00:00Z"),
      deposit("t-dep-2", "2026-11-06T00:00:00Z"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: id,
    })
    expect(status.lastError).toBeNull()
    expect(rows(id).map((r) => r.amount)).toEqual([10000, 10000])
  })

  test("SnapTrade's deposits take over the rule's transfer legs one to one, days apart", async () => {
    const schwab = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    const bank = data.createAccount("person", {
      name: "Dollar current",
      type: "checking",
      currency: "USD",
    }).id
    data.linkAccount("person", bank, {
      provider: "enablebanking",
      externalId: "usd",
    })
    data.saveRules("person", [
      { pattern: "to schwab one", transferAccountId: schwab },
    ])
    // Two $100 transfers from the bank three days apart: the rule makes a
    // leg in Schwab One for each, on the bank's dates.
    data.importTransactions("bank-sync:Test Bank", bank, [
      {
        importedId: "b1",
        date: "2026-11-01",
        amount: -10_000,
        payee: "Transfer to Schwab One",
      },
      {
        importedId: "b2",
        date: "2026-11-04",
        amount: -10_000,
        payee: "Transfer to Schwab One",
      },
    ])
    expect(rows(schwab)).toHaveLength(2)
    const deposit = (transaction_id: string, date: string) => ({
      transaction_id,
      type: "CONTRIBUTION",
      date,
      description: "Tfr EXAMPLE BANK, A HOLDER",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount: "100",
      price: null,
      units: "0",
      fee: "0",
    })
    // The brokerage books each two days after the bank sent it.
    fake.activities = [
      deposit("t-dep-1", "2026-11-03T00:00:00Z"),
      deposit("t-dep-2", "2026-11-06T00:00:00Z"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: schwab,
    })
    expect(status.lastError).toBeNull()
    expect(rows(schwab).map((r) => [r.date, r.amount])).toEqual([
      ["2026-11-03", 10_000],
      ["2026-11-06", 10_000],
    ])
  })
  test("SnapTrade's deposits take over a euro bank's transfer legs one to one, amounts close", async () => {
    const schwab = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    const bank = data.createAccount("person", {
      name: "Euro current",
      type: "checking",
      currency: "EUR",
    }).id
    data.linkAccount("person", bank, {
      provider: "enablebanking",
      externalId: "eur",
    })
    data.saveFxRates("person", [
      { date: "2026-10-30", currency: "USD", rate: 1 },
    ])
    data.saveRules("person", [
      { pattern: "to schwab one", transferAccountId: schwab },
    ])
    // €1000 and €1060 a day apart: the rule makes legs of $1000 and $1060
    // at the day's rate.
    data.importTransactions("bank-sync:Test Bank", bank, [
      {
        importedId: "b1",
        date: "2026-11-01",
        amount: -100_000,
        payee: "Transfer to Schwab One",
      },
      {
        importedId: "b2",
        date: "2026-11-02",
        amount: -106_000,
        payee: "Transfer to Schwab One",
      },
    ])
    expect(rows(schwab).map((r) => r.amount)).toEqual([100_000, 106_000])
    const deposit = (transaction_id: string, date: string, amount: string) => ({
      transaction_id,
      type: "CONTRIBUTION",
      date,
      description: "Tfr EXAMPLE BANK, A HOLDER",
      instrument: null,
      priced_in: { kind: "cash", code: "USD" },
      amount,
      price: null,
      units: "0",
      fee: "0",
    })
    // The bank's rate made $1030 of the €1060 and $1000 of the €1000; the
    // $1030 is within 3% of both legs, the $1000 only of the first.
    fake.activities = [
      deposit("t-dep-2", "2026-11-03T00:00:00Z", "1030"),
      deposit("t-dep-1", "2026-11-04T00:00:00Z", "1000"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: schwab,
    })
    expect(status.lastError).toBeNull()
    expect(rows(schwab).map((r) => [r.date, r.amount])).toEqual([
      ["2026-11-03", 103_000],
      ["2026-11-04", 100_000],
    ])
  })

  test("a split and a journal of shares from Schwab's file and SnapTrade show once", async () => {
    const id = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", id, {
      transactions: [
        `"Transactions  for account Individual ...999 as of 11/30/2026 09:41 PM ET"`,
        `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`,
        `"11/12/2026","Stock Split","ABCD","ABCD CORP","30","","",""`,
        `"11/02/2026","Journaled Shares","WXYZ","WXYZ INC","12","","",""`,
        `Transactions Total,"","","","","","",""`,
      ].join("\n"),
    })
    const fromFile = rows(id)
    expect(fromFile.map((r) => r.payee)).toEqual([
      "Journaled Shares WXYZ",
      "Stock Split ABCD",
    ])
    const shares = (
      transaction_id: string,
      type: string,
      date: string,
      symbol: string,
      units: string
    ) => ({
      transaction_id,
      type,
      date,
      description: "Made-up shares",
      instrument: { kind: "stock", symbol },
      priced_in: { kind: "cash", code: "USD" },
      amount: "0",
      price: null,
      units,
      fee: "0",
    })
    // SnapTrade words them "Split" and "Transfer", a day after the file.
    fake.activities = [
      shares("t-journal", "TRANSFER", "2026-11-03T00:00:00Z", "WXYZ", "12"),
      shares("t-split", "SPLIT", "2026-11-13T00:00:00Z", "ABCD", "30"),
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: id,
    })
    expect(status.lastError).toBeNull()
    expect(rows(id)).toEqual(fromFile)
    await syncSnapTradeNow()
    expect(rows(id)).toEqual(fromFile)
  })
  test("a split from Schwab's file whose memo the person edited shows once after SnapTrade", async () => {
    const id = data.createAccount("person", {
      name: "Schwab One",
      type: "investment",
      currency: "USD",
      onBudget: false,
    }).id
    importSchwabFiles("person", id, {
      transactions: [
        `"Transactions  for account Individual ...999 as of 11/30/2026 09:41 PM ET"`,
        `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"`,
        `"11/12/2026","Stock Split","ABCD","ABCD CORP","30","","",""`,
        `Transactions Total,"","","","","","",""`,
      ].join("\n"),
    })
    const split = data.listTransactions({ accountId: id, limit: 10 }).items[0]
    data.updateTransaction("person", split.id, { notes: "2-for-1 split" })
    const fromFile = rows(id)
    fake.activities = [
      {
        transaction_id: "t-split",
        type: "SPLIT",
        date: "2026-11-13T00:00:00Z",
        description: "Made-up shares",
        instrument: { kind: "stock", symbol: "ABCD" },
        priced_in: { kind: "cash", code: "USD" },
        amount: "0",
        price: null,
        units: "30",
        fee: "0",
      },
    ]
    const status = await connectSnapTrade("person", {
      ...keys,
      snaptradeAccountId: FAKE_ACCOUNT,
      accountId: id,
    })
    expect(status.lastError).toBeNull()
    expect(rows(id)).toEqual(fromFile)
  })
})
