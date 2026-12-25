/**
 * Billing payment provider abstraction.
 *
 * The repo ships a deterministic `mock` provider for local development, demos
 * and tests (no external payment credentials required). It tokenises cards
 * server-side and never persists or returns the PAN/CVC; test cards ending in
 * `0002` are declined so dunning can be exercised end to end. A real PSP
 * (Paystack / Flutterwave / Stripe) plugs in by implementing BillingProvider
 * and returning it from getBillingProvider().
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  cardBrandFor,
  MOCK_DECLINE_LAST4,
  type CardInput,
} from "./billing-engine";

export type TokenizedCard = {
  providerRef: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
};

export type ChargeInput = {
  amount: number;
  currency: "NGN";
  providerPaymentRef: string;
  last4: string;
  reference: string;
  description?: string;
};

export type ChargeResult =
  | { ok: true; providerRef: string }
  | { ok: false; providerRef: string; failureReason: string };

export interface BillingProvider {
  readonly key: string;
  tokenizeCard(card: CardInput): TokenizedCard;
  charge(input: ChargeInput): ChargeResult;
  verifyWebhook(rawBody: string, signature: string | null): boolean;
}

function randomRef(prefix: string): string {
  return `${prefix}_${randomBytes(10).toString("hex")}`;
}

/** Test card ending 0002 simulates a decline on charge. */
export const mockProvider: BillingProvider = {
  key: "mock",
  tokenizeCard(card) {
    const digits = card.number.replace(/\D/g, "");
    return {
      providerRef: randomRef("mock_pm"),
      brand: cardBrandFor(digits),
      last4: digits.slice(-4),
      expMonth: card.expMonth,
      expYear: card.expYear,
    };
  },
  charge(input) {
    if (!input.providerPaymentRef) {
      return {
        ok: false,
        providerRef: randomRef("mock_ch"),
        failureReason: "No payment method on file",
      };
    }
    if (input.last4 === MOCK_DECLINE_LAST4) {
      return {
        ok: false,
        providerRef: randomRef("mock_ch"),
        failureReason: "Card declined by issuer (insufficient funds)",
      };
    }
    return { ok: true, providerRef: randomRef("mock_ch") };
  },
  verifyWebhook(rawBody, signature) {
    return verifyBillingSignature(rawBody, signature);
  },
};

export function getBillingProvider(): BillingProvider {
  return mockProvider;
}

export const BILLING_WEBHOOK_SIGNATURE_HEADER = "x-billing-signature";

/** Secret for mock provider webhooks. Production requires BILLING_WEBHOOK_SECRET. */
export function billingWebhookSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env.BILLING_WEBHOOK_SECRET?.trim();
  if (configured) return configured;
  return env.NODE_ENV === "production" ? "" : "desknaija-billing-dev-secret";
}

export function signBillingWebhook(
  rawBody: string,
  secret: string = billingWebhookSecret(),
): string {
  const hex = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  return `sha256=${hex}`;
}

export function verifyBillingSignature(
  rawBody: string,
  signature: string | null | undefined,
  secret: string = billingWebhookSecret(),
): boolean {
  if (!secret || !signature) return false;
  const provided = signature
    .trim()
    .replace(/^sha256=/i, "")
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;
  const expected = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  const a = Buffer.from(provided, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function mockPaymentRef(prefix: string): string {
  return randomRef(prefix);
}
