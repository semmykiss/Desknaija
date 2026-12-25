import * as React from "react";
import { cn } from "@/lib/utils";

const CHEVRON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")";

/**
 * Styled native select — reliable, accessible, zero JS overhead.
 * The chevron is applied via inline style (not Tailwind bg-[position] utilities) so it
 * cannot be dropped by class merging, and caller background-color utilities never move it.
 */
const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, style, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        "flex h-10 w-full cursor-pointer appearance-none truncate rounded-[10px] border border-input bg-card px-3.5 py-2 pr-9 text-sm text-foreground shadow-xs transition-[border-color,box-shadow] duration-150 hover:border-[hsl(var(--muted-foreground)/0.45)] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:bg-muted/50 disabled:opacity-60",
        className
      )}
      style={{
        backgroundImage: CHEVRON,
        backgroundRepeat: "no-repeat",
        backgroundPosition: "right 0.7rem center",
        backgroundSize: "16px 16px",
        ...style,
      }}
      {...props}
    >
      {children}
    </select>
  )
);
Select.displayName = "Select";

export { Select };
