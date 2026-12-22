import * as React from "react"
import { ChevronDownIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { fieldClass, fieldSizeClass } from "@/components/ui/field"

/**
 * Төхөөрөмжийн өөрийн цэстэй сонголт — урт жагсаалтад хурдан, гараар бичиж хайж болно.
 * Загвар нь Input-тэй ижил; `wrapperClassName` нь өргөнийг, `className` нь өөрийг нь тохируулна.
 */
const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  React.ComponentProps<"select"> & { wrapperClassName?: string }
>(({ className, wrapperClassName, children, ...props }, ref) => (
  <span data-slot="native-select" className={cn("relative block w-full", wrapperClassName)}>
    <select
      ref={ref}
      className={cn(fieldClass, fieldSizeClass, "cursor-pointer appearance-none truncate pr-10", className)}
      {...props}
    >
      {children}
    </select>
    <ChevronDownIcon
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground"
    />
  </span>
))
NativeSelect.displayName = "NativeSelect"

export { NativeSelect }
