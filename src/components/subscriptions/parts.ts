// Small pieces the Subscriptions page, its sheet and Overview share: cadence
// words, the upcoming charges in a window, and the summary Overview shows.
import { renewalDates } from "@/shared/recurrence"
import type {
  Cadence,
  Subscription,
  Subscriptions,
} from "@/shared/subscriptions"
import { addDays } from "@/lib/format"

export const CADENCE: Record<
  Cadence,
  { label: string; every: string; perYear: number }
> = {
  weekly: { label: "Weekly", every: "Week", perYear: 52 },
  monthly: { label: "Monthly", every: "Month", perYear: 12 },
  quarterly: { label: "Quarterly", every: "Quarter", perYear: 4 },
  yearly: { label: "Yearly", every: "Year", perYear: 1 },
}

/** What one subscription costs a month, in its own currency. */
export function perMonth(s: Pick<Subscription, "amount" | "cadence">): number {
  return Math.round((s.amount * CADENCE[s.cadence].perYear) / 12)
}

/** One expected charge: a subscription on a date. */
export type Renewal = { date: string; subscription: Subscription }

/** The active subscriptions' expected charges from `from` to `to`, inclusive, by date then name. */
export function renewalsBetween(
  subscriptions: Subscription[],
  from: string,
  to: string
): Renewal[] {
  return subscriptions
    .filter((s) => s.active)
    .flatMap((s) =>
      // From the server's next renewal on: a charge already in today is
      // not expected again.
      renewalDates(
        s.anchor,
        s.cadence,
        s.nextRenewal > from ? s.nextRenewal : from,
        to
      ).map((date) => ({
        date,
        subscription: s,
      }))
    )
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.subscription.name.localeCompare(b.subscription.name)
    )
}

/**
 * All active subscriptions' cost as one figure: exact when they share a
 * currency, else the server's estimate in the budget's currency at today's
 * rates (`approximate`); null when nothing is tracked or a rate is missing,
 * so nothing is summed across currencies without one.
 */
export function combinedTotal(data: Subscriptions): {
  monthly: number
  yearly: number
  currency: string
  approximate: boolean
} | null {
  const [only, ...rest] = data.totals
  if (!only) return null
  if (!rest.length) return { ...only, approximate: false }
  return data.converted
    ? { ...data.converted, currency: data.currency, approximate: true }
    : null
}

/**
 * Roughly how much one minor unit of `currency` is in the budget's currency,
 * read back from the server's estimate (1 when unknown). Only for scaling the
 * strip's marks, never for a figure.
 */
export function scaleOf(data: Subscriptions, currency: string): number {
  if (currency === data.currency || !data.converted) return 1
  const home = data.totals.find((t) => t.currency === data.currency)
  const foreign = data.totals
    .filter((t) => t.currency !== data.currency)
    .reduce((sum, t) => sum + t.monthly, 0)
  const rate = (data.converted.monthly - (home?.monthly ?? 0)) / foreign
  return Number.isFinite(rate) && rate > 0 ? rate : 1
}

/**
 * The one-glance summary of what renews: per month in the budget's currency
 * when it can be said in one (approximate across currencies), the next few
 * charges, and how many suggestions wait for review. Overview, and any other
 * place that wants a renewals entry, reads this rather than the page's parts.
 */
export type RenewalSummary = {
  /** Active subscriptions. */
  count: number
  /** Per month and year: exact in one currency, `approximate` when converted. */
  monthly: { amount: number; currency: string; approximate: boolean } | null
  /** The next charges from today, up to `limit`. */
  upcoming: {
    id: number
    date: string
    name: string
    amount: number
    currency: string
  }[]
  /** Suggestions waiting to be tracked or dismissed. */
  toReview: number
}

export function renewalSummary(data: Subscriptions, limit = 3): RenewalSummary {
  const active = data.subscriptions.filter((s) => s.active)
  const total = combinedTotal(data)
  const monthly = total
    ? {
        amount: total.monthly,
        currency: total.currency,
        approximate: total.approximate,
      }
    : null
  const upcoming = renewalsBetween(active, data.today, addDays(data.today, 400))
    .slice(0, limit)
    .map(({ date, subscription: s }) => ({
      id: s.id,
      date,
      name: s.name,
      amount: s.amount,
      currency: s.currency,
    }))
  return {
    count: active.length,
    monthly,
    upcoming,
    toReview: data.suggestions.length,
  }
}
