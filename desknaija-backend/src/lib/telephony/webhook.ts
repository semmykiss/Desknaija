/**
 * Shared Twilio webhook verification helpers.
 * Tenant is resolved from a query/header slug so a single public endpoint can
 * serve multiple workspaces. Signature covers the full URL + form params.
 */
import { verifyTwilioSignature } from "./signature";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";

export async function verifyTwilioRequest(
  req: Request,
): Promise<string | null> {
  const url = new URL(req.url);
  const slug =
    url.searchParams.get("tenant") ??
    req.headers.get("x-desknaija-tenant") ??
    req.headers.get("x-desknija-tenant") ??
    DEFAULT_TENANT_SLUG;
  const tenantId = await resolveTenantId(slug);
  if (!tenantId) return null;

  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken || authToken.startsWith("placeholder")) return null;

  // Clone before reading so route handlers can still read the original body.
  const raw = await req.clone().text();
  const params = new URLSearchParams(raw);
  const formParams: Record<string, string | string[]> = {};
  for (const [key, value] of params.entries()) {
    const existing = formParams[key];
    if (existing === undefined) formParams[key] = value;
    else
      formParams[key] = Array.isArray(existing)
        ? [...existing, value]
        : [existing, value];
  }

  const valid = verifyTwilioSignature({
    authToken,
    url: req.url,
    signature: req.headers.get("x-twilio-signature"),
    formParams,
  });
  return valid ? tenantId : null;
}

/** Build TwiML for an IVR menu greeting + gather. */
export function ivrTwiML(greeting: string, gatherAction: string): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather numDigits="1" action="${esc(gatherAction)}" method="POST"><Say voice="Polly.Ayo">${esc(greeting)}</Say></Gather><Say>We didn't receive a selection. Goodbye.</Say><Hangup/></Response>`;
}

/** Minimal confirmation TwiML for a routed action. */
export function messageTwiML(message: string): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Ayo">${esc(message)}</Say><Hangup/></Response>`;
}

/** Dial TwiML to ring all browser softphones registered to a client identity. */
export function clientTwiML(
  identity: string,
  options: { message?: string; callerId?: string | null } = {},
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const callerIdAttr = options.callerId
    ? ` callerId="${esc(options.callerId)}"`
    : "";
  const say = options.message
    ? `<Say voice="Polly.Ayo">${esc(options.message)}</Say>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}<Dial${callerIdAttr}><Client>${esc(identity)}</Client></Dial></Response>`;
}

/** TwiML for an IVR `voicemail` route: message prompt + recording action. */
export function voicemailTwiML(
  recordingAction: string,
  greeting?: string,
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const prompt = greeting?.trim()
    ? esc(greeting.trim())
    : "Please leave a message after the tone. Hang up when you are finished.";
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Ayo">${prompt}</Say><Record maxLength="120" playBeep="true" trim="trim-silence" action="${esc(recordingAction)}" method="POST"/><Say voice="Polly.Ayo">We did not receive a message. Goodbye.</Say><Hangup/></Response>`;
}

/** Dial TwiML for an IVR `forward` route (PSTN number or SIP URI). */
export function dialTwiML(
  target: string,
  options: { message?: string; callerId?: string | null } = {},
): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const isSip = /^sips?:/i.test(target);
  const callerIdAttr = options.callerId
    ? ` callerId="${esc(options.callerId)}"`
    : "";
  const say = options.message
    ? `<Say voice="Polly.Ayo">${esc(options.message)}</Say>`
    : "";
  const destination = isSip
    ? `<Sip>${esc(target)}</Sip>`
    : `<Number>${esc(target)}</Number>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}<Dial${callerIdAttr}>${destination}</Dial></Response>`;
}
