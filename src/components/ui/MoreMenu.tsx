"use client"

import * as React from "react"
import Link from "next/link"
import { ChevronDownIcon, type LucideIcon } from "lucide-react"

import { Button, isApiHref } from "@/components/ui/Button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/Dropdown"

export interface MoreMenuItem {
  label: string
  icon?: LucideIcon
  /** Хаана хүргэх вэ: дотоод хуудас эсвэл `/api/…` татах файл. */
  href?: string
  onSelect?: () => void
  disabled?: boolean
  danger?: boolean
  /** Нэрийн доорх нэг мөр тайлбар. */
  hint?: string
}

export type MoreMenuEntry = MoreMenuItem | false | null | undefined

/**
 * «Бусад» цэс — ховор хэрэглэдэг үйлдлийг гол товчноос салгана.
 * Хуудасны толгойд нэг ногоон товч + энэ цэс л байна.
 */
export function MoreMenu({
  items,
  label = "Бусад",
  size = "md",
  variant = "secondary",
}: {
  items: MoreMenuEntry[]
  label?: string
  size?: "sm" | "md"
  variant?: "secondary" | "ghost"
}) {
  const entries = items.filter((item): item is MoreMenuItem => !!item)
  if (!entries.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant={variant} size={size}>
          {label}
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-80">
        {entries.map(({ label: name, icon: Icon, href, onSelect, disabled, danger, hint }) => {
          const body = (
            <>
              {Icon && <Icon aria-hidden="true" />}
              <span className="min-w-0">
                {name}
                {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
              </span>
            </>
          )
          const shared = { disabled, variant: danger ? ("danger" as const) : ("default" as const) }
          if (href && !disabled) {
            return (
              <DropdownMenuItem key={name} asChild {...shared}>
                {isApiHref(href) ? <a href={href}>{body}</a> : <Link href={href}>{body}</Link>}
              </DropdownMenuItem>
            )
          }
          return (
            <DropdownMenuItem key={name} onSelect={onSelect} {...shared}>
              {body}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
