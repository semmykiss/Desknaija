"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";
import {
  X,
} from "@phosphor-icons/react/ssr";

const Sheet = SheetPrimitive.Root;
const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;
const SheetPortal = SheetPrimitive.Portal;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-[hsl(218_55%_5%/0.62)] backdrop-blur-sm animate-fade-in",
      className,
    )}
    {...props}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

interface SheetContentProps extends Omit<
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
  "title"
> {
  title?: React.ReactNode;
  description?: React.ReactNode;
}

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ className, title, description, children, ...props }, ref) => (
  <SheetPrimitive.Portal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      className={cn(
        "fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-[440px] flex-col border-l border-border bg-card text-card-foreground shadow-[var(--shadow-xl)] animate-slide-up md:max-w-[520px]",
        className,
      )}
      {...props}
    >
      <div className="flex items-start justify-between gap-4 border-b border-divider px-5 py-4">
        <div className="min-w-0 space-y-1">
          <SheetPrimitive.Title className="font-display text-xl font-normal tracking-[-0.01em]">
            {title}
          </SheetPrimitive.Title>
          {description && (
            <SheetPrimitive.Description className="text-sm text-muted-foreground">
              {description}
            </SheetPrimitive.Description>
          )}
        </div>
        <SheetClose className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </SheetClose>
      </div>
      <div className="flex-1 overflow-y-auto p-5">{children}</div>
    </SheetPrimitive.Content>
  </SheetPrimitive.Portal>
));
SheetContent.displayName = SheetPrimitive.Content.displayName;

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetPortal,
  SheetOverlay,
  SheetContent,
};
