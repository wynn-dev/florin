import { Link } from "@tanstack/react-router"
import type { Account } from "@/shared/types"
import { Money } from "@/components/money"

/** Each balance in its native currency, never added across currencies. */
export function AccountsList({ accounts }: { accounts: Account[] }) {
  return (
    <div className="flex flex-col text-sm">
      {accounts
        .filter((a) => !a.closed)
        .map((account) => (
          <Link
            key={account.id}
            to="/accounts/$id"
            params={{ id: String(account.id) }}
            className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-md px-2 hover:bg-muted/60 md:min-h-10"
          >
            <span className="truncate">{account.name}</span>
            <Money cents={account.balance} currency={account.currency} />
          </Link>
        ))}
    </div>
  )
}
