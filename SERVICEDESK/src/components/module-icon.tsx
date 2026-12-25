import type { ComponentType } from "react";
import {
  BookOpen,
  Boxes,
  Briefcase,
  Building2,
  Calendar,
  Car,
  ClipboardList,
  CreditCard,
  Database,
  FileText,
  GraduationCap,
  Headset,
  HeartPulse,
  Home,
  Landmark,
  Package,
  Plane,
  Shield,
  ShoppingBag,
  Stethoscope,
  Truck,
  Users,
  Utensils,
  Wallet,
} from "lucide-react";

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
  "heart-pulse": HeartPulse,
  building: Building2,
  "shopping-bag": ShoppingBag,
  "graduation-cap": GraduationCap,
  landmark: Landmark,
  utensils: Utensils,
  truck: Truck,
  database: Database,
  package: Package,
  calendar: Calendar,
  "file-text": FileText,
  users: Users,
  wallet: Wallet,
  "book-open": BookOpen,
  boxes: Boxes,
  briefcase: Briefcase,
  home: Home,
  stethoscope: Stethoscope,
  car: Car,
  plane: Plane,
  shield: Shield,
  "credit-card": CreditCard,
  "clipboard-list": ClipboardList,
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
