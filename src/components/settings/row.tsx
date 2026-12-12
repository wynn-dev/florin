import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Field, FieldLabel, FieldTitle } from "@/components/ui/field"

/**
 * A settings row: the title at the left, its control at the right, a
 * separator under it. No description: a row that needs explaining has the
 * wrong title.
 */
export function SettingsRow({
  title,
  htmlFor,
  children,
  className,
}: {
  title: ReactNode
  /** The control's id, so the title is its label. */
  htmlFor?: string
  children: ReactNode
  className?: string
}) {
  return (
    <Field
      orientation="horizontal"
      className={cn(
        "min-h-14 justify-between gap-4 border-b py-3 last:border-b-0 sm:gap-6",
        className
      )}
    >
      {htmlFor ? (
        <FieldLabel
          htmlFor={htmlFor}
          className="shrink-0 font-medium whitespace-nowrap"
        >
          {title}
        </FieldLabel>
      ) : (
        <FieldTitle className="min-w-0 shrink-0 whitespace-nowrap">
          {title}
        </FieldTitle>
      )}
      <div className="flex min-w-0 items-center justify-end gap-2">
        {children}
      </div>
    </Field>
  )
}

/** A group of rows under a small heading ("Banks", "Assistants"). */
export function SettingsSection({
  id,
  title,
  aside,
  action,
  children,
}: {
  id?: string
  title?: string
  /** Muted words beside the title: where it comes from, how often. */
  aside?: ReactNode
  /** A button at the heading's right, e.g. [New token]. */
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section id={id} className="flex scroll-mt-20 flex-col">
      {title && (
        <div className="flex min-h-10 items-center justify-between gap-4 border-b">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="shrink-0 text-base font-semibold tracking-tight">
              {title}
            </h2>
            {aside && (
              <span className="truncate text-[13px] text-muted-foreground">
                {aside}
              </span>
            )}
          </div>
          {action && (
            <div className="flex shrink-0 items-center gap-1">{action}</div>
          )}
        </div>
      )}
      <div className="flex flex-col">{children}</div>
    </section>
  )
}

/** Muted text beside a control: a fixed value's reason, a disabled button's wait. */
export function Aside({ children }: { children: ReactNode }) {
  return (
    <span className="truncate text-sm text-muted-foreground">{children}</span>
  )
}
