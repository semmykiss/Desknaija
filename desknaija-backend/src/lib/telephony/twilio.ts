/**
 * Minimal Twilio REST client - official API, plain fetch.
 *
 * Endpoints used:
 *   POST /2010-04-01/Accounts/{sid}/Calls.json          (outbound dial)
 *   GET  /2010-04-01/Accounts/{sid}/Calls/{callSid}.json (status)
 *   GET  /2010-04-01/Accounts/{sid}/Recordings/{sid}.json
 *
 * Credentials (account SID + auth token) come from the server environment,
 * never from the browser. Injectable `fetchImpl` keeps tests offline.
 */
export type TwilioConfig = {
  accountSid: string;
  authToken: string;
};

export function twilioConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): TwilioConfig | null {
  const accountSid = env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = env.TWILIO_AUTH_TOKEN?.trim();
  if (!accountSid || !authToken || accountSid.startsWith("AC_placeholder"))
    return null;
  return { accountSid, authToken };
}

export function twilioApiBase(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.TWILIO_API_BASE ?? "https://api.twilio.com";
}

export class TwilioApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "TwilioApiError";
    this.status = status;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function request<T>(
  config: TwilioConfig,
  path: string,
  init: RequestInit,
  fetchImpl: FetchLike,
): Promise<T> {
  const url = `${twilioApiBase()}${path}`;
  const auth = Buffer.from(`${config.accountSid}:${config.authToken}`).toString(
    "base64",
  );
  const res = await fetchImpl(url, {
    ...init,
    headers: { Authorization: `Basic ${auth}`, ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok)
    throw new TwilioApiError(
      `Twilio API ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  return JSON.parse(text) as T;
}

export type PlaceCallInput = {
  to: string;
  from: string;
  /** TwiML URL or TwiML Bin URL Twilio fetches after the call connects. */
  url?: string;
  twiml?: string;
  statusCallback?: string;
};

/** Place an outbound call. Official POST /Calls.json. */
export async function placeCall(
  config: TwilioConfig,
  input: PlaceCallInput,
  fetchImpl: FetchLike = fetch,
): Promise<{ sid: string; status: string }> {
  const body = new URLSearchParams({ To: input.to, From: input.from });
  if (input.url) body.set("Url", input.url);
  if (input.twiml) body.set("Twiml", input.twiml);
  if (input.statusCallback) body.set("StatusCallback", input.statusCallback);
  const result = await request<{ sid: string; status: string }>(
    config,
    `/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Calls.json`,
    {
      method: "POST",
      body,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    },
    fetchImpl,
  );
  return { sid: result.sid, status: result.status };
}

/** Fetch a call's current status. */
export async function getCall(
  config: TwilioConfig,
  callSid: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ sid: string; status: string; duration: string | null }> {
  return request(
    config,
    `/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Calls/${encodeURIComponent(callSid)}.json`,
    { method: "GET" },
    fetchImpl,
  );
}

/** End an in-progress call (POST /Calls/{sid}.json with Status=completed). */
export async function endCall(
  config: TwilioConfig,
  callSid: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ sid: string; status: string }> {
  const body = new URLSearchParams({ Status: "completed" });
  const result = await request<{ sid: string; status: string }>(
    config,
    `/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Calls/${encodeURIComponent(callSid)}.json`,
    {
      method: "POST",
      body,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    },
    fetchImpl,
  );
  return { sid: result.sid, status: result.status };
}

/** Fetch recording metadata (never the media bytes - consent-gated). */
export async function getRecording(
  config: TwilioConfig,
  recordingSid: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ sid: string; duration: string; status: string; uri: string }> {
  return request(
    config,
    `/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Recordings/${encodeURIComponent(recordingSid)}.json`,
    { method: "GET" },
    fetchImpl,
  );
}
