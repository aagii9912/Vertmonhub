import Link from "next/link"
import type { ReactNode } from "react"
import { ArrowRightIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/** Өөр хуудас руу очих холбоос: ногоон текст + сум. Картын баруун дээд буланд, жагсаалтын доод мөрөнд. */
export function TextLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-8 shrink-0 items-center gap-1 rounded-xs px-1 text-xs font-medium text-brand-strong hover:underline",
        className
      )}
    >
      {children}
      <ArrowRightIcon aria-hidden="true" className="size-4 shrink-0" />
    </Link>
  )
}
