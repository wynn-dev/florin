// What a broken connection needs from the person, read from the words the
// connectors already use for their errors (src/server/ibkr/errors.ts,
// src/server/snaptrade/client.ts). Syncing again can't fix an expired token
// or a broken brokerage link, so those point at the one place that can.

export type Provider = "enable-banking" | "ibkr" | "snaptrade"

export type Recovery =
  /** Trying again may well work (busy, network, a passing failure). */
  | { kind: "retry"; label: "Retry" }
  /** Only the person can fix it, in the connection's settings. */
  | { kind: "settings"; label: string; provider: Provider }

const RETRY: Recovery = { kind: "retry", label: "Retry" }

const settings = (provider: Provider, label: string): Recovery => ({
  kind: "settings",
  label,
  provider,
})

/** The one step that fixes an IBKR report's error. */
export function ibkrRecovery(error: string): Recovery {
  if (/token/i.test(error)) return settings("ibkr", "Update token")
  if (/flex query|query id|query's format|legacy|flex web service/i.test(error))
    return settings("ibkr", "Fix query")
  return RETRY
}

/** The one step that fixes a SnapTrade sync's error. */
export function snaptradeRecovery(error: string): Recovery {
  if (/\bkeys?\b/i.test(error)) return settings("snaptrade", "Update keys")
  // The brokerage's link is fixed in SnapTrade's own dashboard; florin syncs
  // again by itself afterwards, so the settings show how.
  if (/reconnect|no longer has|link to .* is broken/i.test(error))
    return settings("snaptrade", "Reconnect")
  return RETRY
}

/** The words before a connector's "how to fix it": its first sentence. */
export function firstSentence(text: string): string {
  const sentence = text.split(/(?<=[.!?])\s/)[0].replace(/\.$/, "")
  return sentence.length > 90 ? `${sentence.slice(0, 89)}…` : sentence
}
