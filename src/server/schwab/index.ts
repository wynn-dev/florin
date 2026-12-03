// Brings Schwab's two CSV downloads into an investment account kept by
// hand: the positions file replaces its holdings and records its value on
// the file's date; the transactions file goes through importTransactions
// (rules, duplicate-skipping, transfers on arrival). No connector: the
// account's provider stays empty and the person downloads the files when
// they want it brought up to date.
import { desc } from "drizzle-orm"
import { db, schema } from "../db"
import {
  getAccount,
  importTransactions,
  inBatch,
  replaceHoldings,
  setAccountValue,
} from "../data"
import { InvalidInput, checkObject } from "../data/validate"
import { SCHWAB_CURRENCY, parsePositions, parseTransactions } from "./csv"
import type { Actor } from "@/shared/types"
import type { SchwabFiles, SchwabImportResult } from "@/shared/schwab"

/**
 * Imports Schwab's Positions CSV, Transactions CSV, or both, into an
 * investment account, all or nothing, as one Activity entry. Both files are
 * read before anything is written, so an unreadable file changes nothing.
 */
export function importSchwabFiles(
  actor: Actor,
  accountId: number,
  files: SchwabFiles
): SchwabImportResult {
  checkObject(files, "files")
  const { positions, transactions } = files
  for (const [name, text] of [
    ["positions", positions],
    ["transactions", transactions],
  ] as const)
    if (text !== undefined && typeof text !== "string")
      throw new InvalidInput(`${name} must be the file's text`)
  if (!positions?.trim() && !transactions?.trim())
    throw new InvalidInput(
      "Give Schwab's positions file, its transactions file, or both."
    )
  const account = getAccount(accountId)
  if (account.type !== "investment")
    throw new InvalidInput(
      `${account.name} isn't an investment account. Schwab's files go into an investment account.`
    )
  if (account.provider)
    throw new InvalidInput(
      `${account.name} is kept up to date by its connection, so Schwab's files can't be imported into it.`
    )
  if (account.currency !== SCHWAB_CURRENCY)
    throw new InvalidInput(
      `Schwab's files are in US dollars and ${account.name} is in ${account.currency}. Import them into a USD investment account.`
    )
  const held = positions?.trim() ? parsePositions(positions) : null
  const rows = transactions?.trim() ? parseTransactions(transactions) : null

  return inBatch(() =>
    db().transaction((tx) => {
      if (held) {
        replaceHoldings(actor, accountId, held.holdings)
        setAccountValue(actor, accountId, held.total.date, held.total.value)
      }
      const imported = rows
        ? importTransactions(actor, accountId, rows)
        : { added: 0, skipped: 0 }
      // Every line above is in one batch (inBatch): the newest line's.
      const change =
        held || imported.added
          ? (tx
              .select({ batch: schema.changes.batch })
              .from(schema.changes)
              .orderBy(desc(schema.changes.id))
              .limit(1)
              .get()?.batch ?? undefined)
          : undefined
      return {
        holdings: held ? held.holdings.length : null,
        value: held ? held.total : null,
        added: imported.added,
        skipped: imported.skipped,
        change,
      }
    })
  )
}
