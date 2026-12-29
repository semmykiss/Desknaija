import type { ComponentType } from "react";
import {
  BookOpen,
  Stack,
  Briefcase,
  Buildings,
  Calendar,
  Car,
  ClipboardText,
  CreditCard,
  Database,
  FileText,
  GraduationCap,
  Headset,
  Heartbeat,
  House,
  Bank,
  Package,
  Airplane,
  Shield,
  ShoppingBag,
  Stethoscope,
  Truck,
  Users,
  ForkKnife,
  Wallet,
} from "@phosphor-icons/react/ssr";

export const MODULE_ICON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "database", label: "Database" },
  { value: "users", label: "People" },
  { value: "package", label: "Package" },
  { value: "file-text", label: "Document" },
  { value: "calendar", label: "Calendar" },
  { value: "shopping-bag", label: "Shopping" },
  { value: "wallet", label: "Wallet" },
  { value: "building", label: "Building" },
  { value: "heart-pulse", label: "Health" },
  { value: "graduation-cap", label: "Education" },
  { value: "truck", label: "Logistics" },
  { value: "landmark", label: "Government" },
  { value: "home", label: "Home" },
  { value: "briefcase", label: "Briefcase" },
  { value: "shield", label: "Shield" },
  { value: "clipboard-list", label: "Checklist" },
];

const ICONS: Record<string, ComponentType<{ className?: string }>> = {
  headset: Headset,
  "heart-pulse": Heartbeat,
  building: Buildings,
  "shopping-bag": ShoppingBag,
  "graduation-cap": GraduationCap,
  landmark: Bank,
  utensils: ForkKnife,
  truck: Truck,
  database: Database,
  package: Package,
  calendar: Calendar,
  "file-text": FileText,
  users: Users,
  wallet: Wallet,
  "book-open": BookOpen,
  boxes: Stack,
  briefcase: Briefcase,
  home: House,
  stethoscope: Stethoscope,
  car: Car,
  plane: Airplane,
  shield: Shield,
  "credit-card": CreditCard,
  "clipboard-list": ClipboardText,
};

export function ModuleIcon({
  name,
  className,
}: {
  name?: string | null;
  className?: string;
}) {
  const Icon = (name && ICONS[name]) || Database;
  return <Icon className={className ?? "h-4 w-4"} />;
}
