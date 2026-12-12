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
  // Expired (1012), refused (1015) or IP-bound (1013): only a new token helps.
  // Throttled and blocked mention the token too, but waiting is the fix.
  if (/token has expired|accept this flex token|generate a token/i.test(error))
    return settings("ibkr", "Update token")
  // A query IBKR can't find (1014) or no longer serves (1010).
  if (/find this flex query|legacy flex query/i.test(error))
    return settings("ibkr", "Fix query")
  return RETRY
}

/** The one step that fixes a SnapTrade sync's error. */
export function snaptradeRecovery(error: string): Recovery {
  if (/accept these keys/i.test(error))
    return settings("snaptrade", "Update keys")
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
