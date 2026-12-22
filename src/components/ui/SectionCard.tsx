import * as React from "react"
import { type LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Card } from "@/components/ui/Card"

/**
 * SectionCard — гарчигтай хэсгийн карт: 18px гарчиг, нэг мөр тайлбар, баруун талд үйлдэл,
 * доор нь агуулга. Дүрс заавал биш (өнгөгүй).
 */
type SectionCardProps = {
  /** Хэсгийн гарчиг (Монголоор). */
  title: React.ReactNode
  /** lucide дүрс (заавал биш). */
  icon?: LucideIcon
  /** Гарчгийн доорх тайлбар (заавал биш). */
  description?: React.ReactNode
  /** Гарчгийн баруун талын үйлдэл (заавал биш). */
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
  /** Толгой ба биеийг агуулсан дотоод сав-д нэмэх класс. */
  contentClassName?: string
}

function SectionCard({
  title,
  icon: Icon,
  description,
  actions,
  children,
  className,
  contentClassName,
}: SectionCardProps) {
  return (
    <Card className={cn("min-w-0", className)}>
      <div className={cn("p-5 md:p-6", contentClassName)}>
        <div className="flex items-start gap-3">
          {Icon ? (
            <Icon aria-hidden className="mt-1 size-5 shrink-0 text-muted-foreground" />
          ) : null}
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-semibold text-foreground">
              {title}
            </h3>
            {description ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </Card>
  )
}

export { SectionCard }
