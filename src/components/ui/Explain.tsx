import * as React from "react"
import { ChevronDownIcon, CircleHelpIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * «Тайлбар» — тооцооны дүрэм, эх сурвалж, урт зөвлөмж. Анхдагчаар хаалттай:
 * өдөр тутмын хүнд дэлгэц цэвэр, шинэ хүнд нэг дарахад бүх тайлбар нээгдэнэ.
 * Алдаа, анхааруулгыг энд бүү нуу — тэдгээр нь Alert.
 */
export function Explain({
  label = "Тайлбар",
  children,
  className,
  defaultOpen = false,
}: {
  label?: string
  children: React.ReactNode
  className?: string
  defaultOpen?: boolean
}) {
  return (
    <details className={cn("group/explain", className)} open={defaultOpen || undefined}>
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-sm text-xs font-medium text-brand-strong hover:underline [&::-webkit-details-marker]:hidden">
        <CircleHelpIcon aria-hidden="true" className="size-4 shrink-0" />
        {label}
        <ChevronDownIcon
          aria-hidden="true"
          className="size-4 shrink-0 transition-transform group-open/explain:rotate-180"
        />
      </summary>
      <div className="mt-2 max-w-[72ch] space-y-2 rounded-lg bg-surface-2 px-4 py-3 text-xs text-fg-2">
        {children}
      </div>
    </details>
  )
}
