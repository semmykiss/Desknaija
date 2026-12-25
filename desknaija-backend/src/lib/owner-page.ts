/**
 * server-side guards for `/owner` pages.
 *
 * Flag off → 404 (the console does not exist). No owner session → redirect
 * to the console login. Tenant NextAuth sessions never satisfy these guards.
 */
import { notFound, redirect } from "next/navigation";
import {
  getPlatformOwnerFromSession,
  ownerConsoleEnabled,
} from "@/lib/services/platform";
import type { PlatformOwner } from "@/lib/db/schema";

export function ensureOwnerConsole(): void {
  if (!ownerConsoleEnabled()) notFound();
}

export async function requireOwnerPage(): Promise<PlatformOwner> {
  ensureOwnerConsole();
  const owner = await getPlatformOwnerFromSession();
  if (!owner) redirect("/owner/login");
  return owner;
}

export async function redirectIfOwnerSignedIn(): Promise<void> {
  ensureOwnerConsole();
  const owner = await getPlatformOwnerFromSession();
  if (owner) redirect("/owner");
}
