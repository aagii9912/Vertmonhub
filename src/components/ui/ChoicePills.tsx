"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

export interface ChoicePill<K extends string = string> {
  key: K
  label: React.ReactNode
  /** Тоо. Мэдэгдэхгүй бол null/undefined — 0 гэж бүү дамжуул. */
  count?: number | null
  /** Анхаарал татах тоо: хоцорсон = danger, хийгээгүй үлдсэн = marker. */
  tone?: "default" | "danger" | "marker"
  icon?: React.ReactNode
  title?: string
  disabled?: boolean
  "aria-label"?: string
}

const countTone = {
  default: "text-muted-foreground",
  danger: "rounded-full bg-status-danger-soft px-2 text-status-danger",
  marker: "rounded-full bg-marker-soft px-2 text-marker-ink",
} as const

/**
 * Нэг дарж сольдог сонголт.
 *  segmented — нэг жагсаалтын харагдац (2–5 сонголт, саарал зам дээр цагаан товч);
 *  pills     — шүүх товчнууд (тоотой байж болно).
 * Сонгогдсон нь зөөлөн ногоон/цагаан; дүүргэсэн ногоон нь зөвхөн гол үйлдлийн товчинд.
 */
export function ChoicePills<K extends string>({
  label,
  options,
  value,
  onChange,
  variant = "pills",
  size = "md",
  className,
}: {
  /** Дэлгэц уншигчид зориулсан бүлгийн нэр. */
  label: string
  options: ChoicePill<K>[]
  value: K | null
  onChange: (key: K) => void
  variant?: "pills" | "segmented"
  size?: "sm" | "md"
  className?: string
}) {
  const segmented = variant === "segmented"
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex w-fit max-w-full flex-wrap items-center",
        segmented ? "gap-1 rounded-lg bg-surface-3 p-1" : "gap-2",
        className
      )}
    >
      {options.map((option) => {
        const active = option.key === value
        return (
          <button
            key={option.key}
            type="button"
            aria-pressed={active}
            aria-label={option["aria-label"]}
            title={option.title}
            disabled={option.disabled}
            onClick={() => onChange(option.key)}
            className={cn(
              "inline-flex shrink-0 items-center gap-2 font-medium whitespace-nowrap transition-colors disabled:opacity-50 [&_svg]:size-[18px] [&_svg]:shrink-0",
              size === "sm" ? "h-9 px-3 text-xs" : "h-10 px-4 text-sm",
              segmented
                ? cn(
                    "rounded-sm",
                    active
                      ? "bg-surface text-brand-strong shadow-sm"
                      : "text-fg-2 hover:text-foreground"
                  )
                : cn(
                    "rounded-full border",
                    active
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-border-strong bg-surface text-fg-2 hover:border-control hover:text-foreground"
                  )
            )}
          >
            {option.icon}
            {option.label}
            {option.count != null && (
              <span className={cn("num text-xs", active && !option.tone ? "text-current" : countTone[option.tone ?? "default"])}>
                {option.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
