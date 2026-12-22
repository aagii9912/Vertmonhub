"use client"

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"

import { Button } from "@/components/ui/Button"
import { cn } from "@/lib/utils"

export interface YearMonth {
  year: number
  /** 1–12 */
  month: number
}

export function shiftMonth({ year, month }: YearMonth, by: number): YearMonth {
  const index = year * 12 + (month - 1) + by
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

const isSame = (a: YearMonth, b: YearMonth) => a.year === b.year && a.month === b.month
const isBefore = (a: YearMonth, b: YearMonth) => a.year * 12 + a.month < b.year * 12 + b.month

/**
 * Сар солих: ‹ 2026 оны 12-р сар ›. `current` өгвөл өөр сар үзэж байхад «Энэ сар» товч гарна;
 * `max` нь хойш явах хязгаар (өгөөгүй бол хязгааргүй).
 */
export function MonthStepper({
  value,
  onChange,
  current,
  max,
  className,
}: {
  value: YearMonth
  onChange: (value: YearMonth) => void
  current?: YearMonth
  max?: YearMonth
  className?: string
}) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="flex items-center rounded-md border border-control bg-surface">
        <Button type="button" variant="ghost" size="icon" aria-label="Өмнөх сар" title="Өмнөх сар" onClick={() => onChange(shiftMonth(value, -1))}>
          <ChevronLeftIcon aria-hidden="true" />
        </Button>
        <span aria-live="polite" className="num min-w-40 text-center text-sm font-medium text-foreground">
          {value.year} оны {value.month}-р сар
        </span>
        <Button type="button" variant="ghost" size="icon" aria-label="Дараагийн сар" title="Дараагийн сар"
          disabled={!!max && !isBefore(value, max)} onClick={() => onChange(shiftMonth(value, 1))}>
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
      {current && !isSame(value, current) && (
        <Button type="button" variant="ghost" onClick={() => onChange(current)}>
          Энэ сар
        </Button>
      )}
    </div>
  )
}
