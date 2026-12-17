"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";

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
      "fixed inset-0 z-50 bg-background/80 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ className, title, ...props }, ref) => (
  <SheetPrimitive.Portal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      className={cn(
        "fixed top-0 right-0 h-full w-full max-w-[420px] md:max-w-[480px] z-50 bg-card shadow-2xl flex flex-col animate-in slide-in-from-right-2",
        className
      )}
      {...props}
    >
      <div className="flex items-center justify-between p-4 border-b border-border">
        {title && <SheetPrimitive.Title className="text-lg font-semibold tracking-tight">{title}</SheetPrimitive.Title>}
        <SheetTrigger asChild>
          <SheetClose className="rounded-sm opacity-50 ring-offset-background transition-opacity hover:opacity-100 hover:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none absolute right-2 top-2">
            <span className="sr-only">Close</span>
            <X className="h-5 w-5" />
          </SheetClose>
        </SheetTrigger>
      </div>
      <SheetPrimitive.Content className="flex-1 overflow-y-auto p-4 space-y-4" />
    </SheetPrimitive.Content>
  </SheetPrimitive.Portal>
));
SheetContent.displayName = SheetPrimitive.Content.displayName;

interface SheetContentProps extends Omit<React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>, "title"> {
  title?: React.ReactNode;
}

export { Sheet, SheetTrigger, SheetClose, SheetPortal, SheetOverlay, SheetContent };
