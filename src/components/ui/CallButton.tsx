import * as React from "react"
import { PhoneIcon } from "lucide-react"

import { Button, type ButtonProps } from "@/components/ui/Button"
import { normalizePhone } from "@/lib/utils/phone"

/** 99112233, +976 99112233 → «9911 2233»; бусад урттай дугаарыг хэвээр үлдээнэ. */
export function formatPhone(phone?: string | null): string {
  const digits = normalizePhone(phone)
  if (digits?.length === 8) return `${digits.slice(0, 4)} ${digits.slice(4)}`
  return (phone ?? "").trim()
}

/**
 * «Залгах 9911 2233» — борлуулалтын хамгийн олон дардаг товч: үйлдэл, дугаар хоёул харагдана.
 * Утасгүй бол юу ч зурахгүй.
 */
export function CallButton({
  phone,
  showNumber = true,
  size = "sm",
  variant = "secondary",
  className,
}: {
  phone?: string | null
  showNumber?: boolean
  size?: ButtonProps["size"]
  variant?: ButtonProps["variant"]
  className?: string
}) {
  const digits = normalizePhone(phone)
  if (!digits) return null
  return (
    <Button
      href={`tel:${digits}`}
      size={size}
      variant={variant}
      className={className}
      aria-label={`Залгах ${formatPhone(phone)}`}
    >
      <PhoneIcon aria-hidden="true" />
      Залгах
      {showNumber && <span className="num">{formatPhone(phone)}</span>}
    </Button>
  )
}
