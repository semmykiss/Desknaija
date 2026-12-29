import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[10.5px] font-semibold uppercase leading-[1.5] tracking-[0.05em] transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-border bg-muted text-foreground",
        destructive:
          "border-status-breached/20 bg-status-breached-soft text-status-breached",
        outline: "border-border bg-card text-foreground",
        success:
          "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
        warning:
          "border-status-pending/25 bg-status-pending-soft text-status-pending",
        info: "border-status-open/20 bg-status-open-soft text-status-open",
        open: "border-status-open/20 bg-status-open-soft text-status-open",
        pending:
          "border-status-pending/25 bg-status-pending-soft text-status-pending",
        resolved:
          "border-status-resolved/25 bg-status-resolved-soft text-status-resolved",
        breached:
          "border-status-breached/20 bg-status-breached-soft text-status-breached",
        ghost:
          "border-transparent bg-transparent hover:bg-accent hover:text-accent-foreground",
      },
      size: {
        default: "h-6 px-2",
        sm: "h-5 px-1.5 text-[10px]",
        lg: "h-7 px-2.5 text-xs",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant, size, ...props }, ref) => {
    return (
      <span
        ref={ref}
        className={cn(badgeVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Badge.displayName = "Badge";

export { Badge, badgeVariants };
