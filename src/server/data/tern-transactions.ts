import { and, desc, eq, sql } from "drizzle-orm"
import { schema } from "../db"
import type { Database } from "../db"

const { accounts, categories, payees, transactions } = schema
const maxResults = 10

// One Florin database per owner. The service must verify the client grant on
// each call and supply that owner's ledger. Never fall back to the process db().
type Ledger = Pick<Database, "select">

// Import rules can copy raw bank descriptions into the payee name. Only use
// manual payees; never fall back to notes, import text or account names.
const title = sql<string>`substr(coalesce(
  case when ${transactions.transferId} is not null then 'Transfer'
       when ${accounts.provider} is null and ${transactions.importedId} is null
            and ${transactions.importedPayee} is null then ${payees.name} end,
  ${categories.name}, 'Transaction'), 1, 200)`

function hits(ledger: Ledger) {
  return ledger
    .select({
      kind: sql<"transaction">`'transaction'`,
      id: transactions.id,
      title,
      date: transactions.date,
      amount: transactions.amount,
      currency: accounts.currency,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(payees, eq(payees.id, transactions.payeeId))
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
}

// Do not let a malformed ledger row invalidate the whole group in Tern.
const validHit = and(
  sql`${transactions.id} between 1 and ${Number.MAX_SAFE_INTEGER}`,
  sql`typeof(${transactions.amount}) = 'integer' and ${transactions.amount} between ${Number.MIN_SAFE_INTEGER} and ${Number.MAX_SAFE_INTEGER}`,
  sql`length(${transactions.date}) = 10 and date(${transactions.date}) = ${transactions.date}`,
  sql`${accounts.currency} glob '[A-Z][A-Z][A-Z]'`
)

/** Search the visible title only. A match must not reveal hidden text either. */
export function searchTransactionsForTern(
  ledger: Ledger,
  query: string,
  limit = maxResults
) {
  const term = query.trim()
  if (!term || term.length > 200 || term.includes("\0")) return []
  if (!Number.isSafeInteger(limit) || limit < 1) return []
  return hits(ledger)
    .where(and(validHit, sql`instr(lower(${title}), lower(${term})) > 0`))
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(Math.min(limit, maxResults))
    .all()
}
