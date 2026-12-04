import { createFileRoute } from "@tanstack/react-router"
import { body } from "@/server/http"
import {
  connectSnapTrade,
  disconnectSnapTrade,
  getSnapTradeStatus,
  respondSnapTrade,
} from "@/server/snaptrade"
import "@/server/job-list"
import type { SnapTradeConnect } from "@/shared/snaptrade"

/**
 * The SnapTrade connection: GET its status (never the keys), PUT the keys
 * and the account to sync (kept only once SnapTrade accepts them; then it
 * syncs), DELETE to disconnect (the account and its history stay).
 */
export const Route = createFileRoute("/api/connections/snaptrade/")({
  server: {
    handlers: {
      GET: () => respondSnapTrade(() => getSnapTradeStatus()),
      PUT: ({ request }) =>
        respondSnapTrade(async () =>
          connectSnapTrade("person", await body<SnapTradeConnect>(request))
        ),
      DELETE: () => respondSnapTrade(() => disconnectSnapTrade("person")),
    },
  },
})
