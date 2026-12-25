/**
 * AI provider abstraction.
 *
 * Pure module: no DB, no framework. Supports OpenAI-compatible chat
 * completions, Anthropic Messages, Ollama and a deterministic "mock" provider
 * used for local dev, demos and tests when no usable key is configured.
 *
 * Prompts are built by `src/lib/ai/prompts.ts`; the mock provider returns the
 * pre-built deterministic template supplied by the caller (`mockText`), so
 * every copilot flow works end-to-end without network access.
 */

export type AiRole = "system" | "user" | "assistant";

export type AiMessage = { role: AiRole; content: string };

export type AiTask =
  "ticket_reply" | "ticket_summary" | "chat_reply" | "kb_answer";

export type AiProviderName = "mock" | "openai" | "anthropic" | "ollama";

export type AiConfig = {
  provider: AiProviderName;
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  /** True when a real provider is configured (provider !== mock). */
  live: boolean;
};

export type AiCompletionRequest = {
  task: AiTask;
  messages: AiMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Deterministic output used by the mock provider; never sent to a live provider. */
  mockText: string;
};

export type AiUsage = { promptTokens?: number; completionTokens?: number };

export type AiCompletion = {
  text: string;
  provider: AiProviderName;
  model: string;
  usage: AiUsage;
};

export class AiProviderError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "AiProviderError";
    this.status = status;
  }
}

export const MOCK_AI_MODEL = "desknaija-copilot-mock";
export const DEFAULT_AI_TIMEOUT_MS = 20_000;

const PROVIDERS: AiProviderName[] = ["mock", "openai", "anthropic", "ollama"];

const DEFAULT_MODELS: Record<AiProviderName, string> = {
  mock: MOCK_AI_MODEL,
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  ollama: "llama3.1",
};

const DEFAULT_BASE_URLS: Record<Exclude<AiProviderName, "mock">, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  ollama: "http://127.0.0.1:11434",
};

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
  if (!Number.isFinite(n)) return DEFAULT_AI_TIMEOUT_MS;
  return Math.min(60_000, Math.max(1_000, Math.round(n)));
}

/**
 * Resolve the effective provider configuration. Missing/placeholder keys for
 * paid providers fall back to the mock provider; Ollama needs no key.
 */
export function resolveAiConfig(
  env: Record<string, string | undefined> = process.env,
): AiConfig {
  const requested = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const candidate: AiProviderName = (PROVIDERS as string[]).includes(requested)
    ? (requested as AiProviderName)
    : "mock";

  const apiKey = (env.AI_API_KEY ?? "").trim();
  const timeoutMs = parseTimeout(env.AI_TIMEOUT_MS);
  const modelOverride = (env.AI_MODEL ?? "").trim();

  let provider: AiProviderName = candidate;
  if (candidate === "openai" || candidate === "anthropic") {
    if (looksLikePlaceholder(apiKey)) provider = "mock";
  }

  if (provider === "mock") {
    return {
      provider: "mock",
      apiKey: "",
      model: MOCK_AI_MODEL,
      baseUrl: "",
      timeoutMs,
      live: false,
    };
  }

  const baseUrl = (
    (env.AI_BASE_URL ?? "").trim() || DEFAULT_BASE_URLS[provider]
  ).replace(/\/+$/, "");
  return {
    provider,
    apiKey,
    model: modelOverride || DEFAULT_MODELS[provider],
    baseUrl,
    timeoutMs,
    live: true,
  };
}

/** Safe summary for API responses: never leaks the API key or base URL. */
export function publicAiConfig(config: AiConfig) {
  return {
    provider: config.provider,
    model: config.model,
    mode: config.live ? ("live" as const) : ("mock" as const),
  };
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : undefined;
}

function buildOpenAiBody(req: AiCompletionRequest, model: string) {
  return {
    model,
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    temperature: req.temperature ?? 0.3,
    max_tokens: req.maxTokens ?? 700,
  };
}

function buildAnthropicBody(req: AiCompletionRequest, model: string) {
  const system = req.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const messages = req.messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
    }));
  return {
    model,
    system,
    messages: messages.length
      ? messages
      : [{ role: "user", content: "Continue." }],
    temperature: req.temperature ?? 0.3,
    max_tokens: req.maxTokens ?? 700,
  };
}

function buildOllamaBody(req: AiCompletionRequest, model: string) {
  return {
    model,
    stream: false,
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    options: {
      temperature: req.temperature ?? 0.3,
      num_predict: req.maxTokens ?? 700,
    },
  };
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 300);
  } catch {
    return "";
  }
}

export type CompleteOptions = {
  config?: AiConfig;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

/**
 * Run one completion. The mock provider returns `request.mockText` without any
 * network call; live providers POST to their chat endpoint with a timeout.
 */
export async function aiComplete(
  request: AiCompletionRequest,
  options: CompleteOptions = {},
): Promise<AiCompletion> {
  const config = options.config ?? resolveAiConfig(options.env ?? process.env);

  if (!config.live || config.provider === "mock") {
    return {
      text: request.mockText,
      provider: "mock",
      model: MOCK_AI_MODEL,
      usage: {},
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);

  try {
    let url: string;
    let headers: Record<string, string>;
    let body: unknown;

    if (config.provider === "openai") {
      url = `${config.baseUrl}/chat/completions`;
      headers = {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      };
      body = buildOpenAiBody(request, config.model);
    } else if (config.provider === "anthropic") {
      url = `${config.baseUrl}/v1/messages`;
      headers = {
        "content-type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
      };
      body = buildAnthropicBody(request, config.model);
    } else {
      url = `${config.baseUrl}/api/chat`;
      headers = { "content-type": "application/json" };
      body = buildOllamaBody(request, config.model);
    }

    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      const aborted = (err as { name?: string })?.name === "AbortError";
      throw new AiProviderError(
        aborted ? "AI provider timed out" : "AI provider request failed",
      );
    }

    if (!res.ok) {
      const detail = await readErrorBody(res);
      throw new AiProviderError(
        `AI provider returned ${res.status}${detail ? `: ${detail}` : ""}`,
        res.status,
      );
    }

    const json = (await res.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!json) throw new AiProviderError("AI provider returned invalid JSON");

    let text = "";
    let usage: AiUsage = {};

    if (config.provider === "openai") {
      const choices = Array.isArray(json.choices)
        ? (json.choices as Array<Record<string, unknown>>)
        : [];
      const message = choices[0]?.message as
        Record<string, unknown> | undefined;
      text = readString(message?.content);
      const u = json.usage as Record<string, unknown> | undefined;
      usage = {
        promptTokens: readNumber(u?.prompt_tokens),
        completionTokens: readNumber(u?.completion_tokens),
      };
    } else if (config.provider === "anthropic") {
      const content = Array.isArray(json.content)
        ? (json.content as Array<Record<string, unknown>>)
        : [];
      text = content
        .filter((c) => c.type === "text")
        .map((c) => readString(c.text))
        .join("\n")
        .trim();
      const u = json.usage as Record<string, unknown> | undefined;
      usage = {
        promptTokens: readNumber(u?.input_tokens),
        completionTokens: readNumber(u?.output_tokens),
      };
    } else {
      const message = json.message as Record<string, unknown> | undefined;
      text = readString(message?.content);
      usage = {
        promptTokens: readNumber(json.prompt_eval_count),
        completionTokens: readNumber(json.eval_count),
      };
    }

    if (!text)
      throw new AiProviderError("AI provider returned an empty response");

    return { text, provider: config.provider, model: config.model, usage };
  } finally {
    clearTimeout(timer);
  }
}
