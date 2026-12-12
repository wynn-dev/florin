import { Link, useRouterState } from "@tanstack/react-router"
import { SearchIcon } from "lucide-react"
import type { ReactNode } from "react"
import { PhoneMenu } from "@/components/bottom-bar"
import { Button } from "@/components/ui/button"
import { openPalette } from "@/lib/commands"

/**
 * The top of every page: the serif title (after its breadcrumb parent), a
 * quiet dateline under it, and the page's actions at the right. On a phone
 * also Search, which opens the palette full-screen, and on Home the ⋯ menu.
 * There is no sidebar toggle: ⌘B, or the sidebar's edge.
 */
export function SiteHeader({
  title,
  dateline,
  parent,
  actions,
}: {
  title: ReactNode
  dateline?: ReactNode
  parent?: { label: string; to: string }
  actions?: ReactNode
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return (
    <header className="flex shrink-0 items-end gap-3 px-4 pt-4 pb-3 md:px-8 md:pt-9 md:pb-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {parent && (
          <Link
            to={parent.to}
            className="w-fit text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            ‹ {parent.label}
          </Link>
        )}
        <h1 className="truncate text-headline">{title}</h1>
        {dateline && (
          <div className="truncate text-[13px] text-muted-foreground">
            {dateline}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5 pb-0.5">
        {actions}
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          onClick={() => openPalette()}
        >
          <SearchIcon />
          <span className="sr-only">Search</span>
        </Button>
        {pathname === "/" && <PhoneMenu className="md:hidden" />}
      </div>
    </header>
  )
}
