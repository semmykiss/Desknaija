/**
 * Speech-to-text for voicemail transcripts.
 *
 * Uses OpenAI-compatible `/audio/transcriptions` (OpenAI, Groq, or a local
 * whisper server) via plain fetch. Keys are server-only. When no key is
 * configured `resolveTranscriptionConfig` returns null and the service marks
 * the voicemail transcript as `unavailable` so agents can retry later.
 */

export type TranscriptionConfig = {
  provider: "openai" | "mock";
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  live: boolean;
};

export class TranscriptionError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "TranscriptionError";
    this.status = status;
  }
}

export const DEFAULT_TRANSCRIPTION_MODEL = "whisper-1";
export const DEFAULT_TRANSCRIPTION_TIMEOUT_MS = 25_000;
export const MAX_TRANSCRIPTION_BYTES = 25 * 1024 * 1024;
export const MAX_TRANSCRIPT_CHARS = 12_000;

function looksLikePlaceholder(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (!v) return true;
  return (
    v === "placeholder" ||
    v.startsWith("placeholder") ||
    v.includes("placeholder") ||
    v.startsWith("your_") ||
    v.startsWith("your-") ||
    v === "changeme" ||
    v === "test"
  );
}

function parseTimeout(raw: string | undefined): number {
  const n = raw ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_TRANSCRIPTION_TIMEOUT_MS;
  return Math.min(120_000, Math.max(1_000, Math.round(n)));
}

/**
 * Resolve transcription configuration. Explicit `TRANSCRIPTION_PROVIDER=mock`
 * enables deterministic dev/test transcripts; otherwise a usable API key is
 * required (falls back to `AI_API_KEY` when `TRANSCRIPTION_API_KEY` is unset).
 */
export function resolveTranscriptionConfig(
  env: Record<string, string | undefined> = process.env,
): TranscriptionConfig | null {
  const provider = (env.TRANSCRIPTION_PROVIDER ?? "openai").trim().toLowerCase();
  const timeoutMs = parseTimeout(env.TRANSCRIPTION_TIMEOUT_MS);
  const model =
    (env.TRANSCRIPTION_MODEL ?? "").trim() || DEFAULT_TRANSCRIPTION_MODEL;
  if (provider === "mock") {
    return {
      provider: "mock",
      apiKey: "",
      model,
      baseUrl: "",
      timeoutMs,
      live: false,
    };
  }
  if (provider !== "openai") return null;
  const apiKey = (
    env.TRANSCRIPTION_API_KEY ??
    env.AI_API_KEY ??
    ""
  ).trim();
  if (looksLikePlaceholder(apiKey)) return null;
  const baseUrl = (
    (env.TRANSCRIPTION_BASE_URL ?? "").trim() ||
    (env.AI_BASE_URL ?? "").trim() ||
    "https://api.openai.com/v1"
  ).replace(/\/+$/, "");
  return { provider: "openai", apiKey, model, baseUrl, timeoutMs, live: true };
}

/** Safe public status for the UI (never includes keys or base URLs). */
export function publicTranscriptionConfig(
  config: TranscriptionConfig | null,
) {
  if (!config) return { configured: false, mode: "unavailable" as const };
  return {
    configured: true,
    mode: config.live ? ("live" as const) : ("mock" as const),
    provider: config.provider,
    model: config.model,
  };
}

export type TranscribeInput = {
  audio: Blob;
  filename?: string;
  language?: string;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export async function transcribeAudio(
  config: TranscriptionConfig,
  input: TranscribeInput,
  fetchImpl: FetchLike = fetch,
): Promise<{ text: string; provider: string; model: string }> {
  if (input.audio.size === 0)
    throw new TranscriptionError("Recording is empty and cannot be transcribed");
  if (input.audio.size > MAX_TRANSCRIPTION_BYTES)
    throw new TranscriptionError("Recording is too large to transcribe");

  if (!config.live || config.provider === "mock") {
    return {
      text:
        "[Mock transcript] Speech-to-text is in mock mode. Configure TRANSCRIPTION_API_KEY for real voicemail transcripts.",
      provider: "mock",
      model: config.model,
    };
  }

  const form = new FormData();
  form.append(
    "file",
    input.audio,
    input.filename ?? "voicemail.mp3",
  );
  form.append("model", config.model);
  form.append("response_format", "json");
  if (input.language) form.append("language", input.language);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetchImpl(`${config.baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers: { authorization: `Bearer ${config.apiKey}` },
        body: form,
        signal: controller.signal,
      });
    } catch (e) {
      const aborted = (e as { name?: string })?.name === "AbortError";
      throw new TranscriptionError(
        aborted
          ? "Transcription provider timed out"
          : "Transcription provider request failed",
      );
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new TranscriptionError(
        `Transcription provider returned ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        res.status,
      );
    }
    const json = (await res.json().catch(() => null)) as
      | { text?: unknown }
      | null;
    const text =
      json && typeof json.text === "string" ? json.text.trim() : "";
    if (!text)
      throw new TranscriptionError("Transcription provider returned no text");
    return {
      text: text.slice(0, MAX_TRANSCRIPT_CHARS),
      provider: config.provider,
      model: config.model,
    };
  } finally {
    clearTimeout(timer);
  }
}
