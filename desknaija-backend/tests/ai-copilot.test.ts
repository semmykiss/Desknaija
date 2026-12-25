import { describe, expect, it, vi } from "vitest";
import {
  AiProviderError,
  aiComplete,
  MOCK_AI_MODEL,
  publicAiConfig,
  resolveAiConfig,
  type AiConfig,
} from "@/lib/ai/provider";
import {
  buildTicketContext,
  clampText,
  fallbackChatReply,
  fallbackKbAnswer,
  fallbackTicketReply,
  fallbackTicketSummary,
  kbAnswerMessages,
  matchKb,
  normalizeTone,
  parseSummary,
  publicSources,
  redactSensitive,
  sanitizeInstruction,
  ticketReplyMessages,
  ticketSummaryMessages,
  mergeTicketHistory,
  type KbArticleInput,
  type TicketAssistInput,
} from "@/lib/ai/prompts";
import {
  AI_RATE_WINDOW_MS,
  aiRateLimitPerWindow,
  checkAiRateLimit,
  DEFAULT_AI_RATE_LIMIT,
  resetAiRateLimits,
} from "@/lib/ai/rate-limit";
import { isFeatureEnabled } from "@/lib/features";
import { PLANS, planFeatureMap } from "@/lib/platform-engine";
import { ROLE_DEFS } from "@/lib/authz/permissions";
import { chatReplyMessages } from "@/lib/ai/prompts";

const articles: KbArticleInput[] = [
  {
    id: "a1",
    title: "How to reset your password",
    slug: "reset-password",
    body: "If you can't sign in, click Forgot password? on the login screen and enter your work email. We will send you a reset link that expires after one hour.",
  },
  {
    id: "a2",
    title: "How long do refunds take?",
    slug: "refund-timeline",
    body: "Once a refund is approved it is processed within 24 hours. Card refunds appear on your statement within 3-5 business days.",
  },
  {
    id: "a3",
    title: "Setting up WhatsApp notifications",
    slug: "whatsapp-notifications",
    body: "Go to Settings, Notifications and toggle WhatsApp updates on, then verify your phone number.",
  },
];

const ticketInput: TicketAssistInput = {
  ticket: {
    id: "t1",
    number: 42,
    subject: "Can't sign in after password reset",
    status: "open",
    priority: "high",
    type: "question",
    channel: "email",
    tags: ["account"],
    createdAt: "2026-01-01T10:00:00.000Z",
  },
  customer: { name: "Aisha Bello", email: "aisha@example.ng", company: "Bello Ltd" },
  messages: [
    {
      authorType: "customer",
      authorName: "Aisha Bello",
      body: "Hi, I requested a password reset but the link says it expired. Can you help?",
      isInternal: false,
      createdAt: "2026-01-01T10:00:00.000Z",
    },
    {
      authorType: "agent",
      authorName: "Ngozi Eze",
      body: "Internal: customer may be on the legacy auth pool, check before resetting.",
      isInternal: true,
      createdAt: "2026-01-01T10:10:00.000Z",
    },
  ],
  kb: [],
  tone: "friendly",
};

const liveConfig: AiConfig = {
  provider: "openai",
  apiKey: "sk-test",
  model: "gpt-test",
  baseUrl: "https://api.example.test/v1",
  timeoutMs: 5000,
  live: true,
};

describe("Phase 4-A AI copilot - configuration", () => {
  it("is a tenant feature flag and is granted on trial, Pro and Enterprise, not Starter", () => {
    expect(isFeatureEnabled("aiCopilot", { features: { aiCopilot: true } }, {})).toBe(true);
    expect(isFeatureEnabled("aiCopilot", { features: {} }, {})).toBe(false);
    expect(isFeatureEnabled("aiCopilot", {}, { FEATURE_AI_COPILOT: "1" })).toBe(true);
    expect(isFeatureEnabled("aiCopilot", { features: { aiCopilot: true } }, { FEATURE_AI_COPILOT: "0" })).toBe(false);
    expect(PLANS.free.features).toContain("aiCopilot");
    expect(PLANS.pro.features).toContain("aiCopilot");
    expect(PLANS.enterprise.features).toContain("aiCopilot");
    expect(PLANS.starter.features).not.toContain("aiCopilot");
    expect(planFeatureMap("pro").aiCopilot).toBe(true);
    expect(planFeatureMap("starter").aiCopilot).toBe(false);
  });

  it("grants ai.use to support roles, not read-only or requester roles", () => {
    expect(ROLE_DEFS.tenant_admin.permissions).toContain("ai.use");
    expect(ROLE_DEFS.department_manager.permissions).toContain("ai.use");
    expect(ROLE_DEFS.group_supervisor.permissions).toContain("ai.use");
    expect(ROLE_DEFS.agent.permissions).toContain("ai.use");
    expect(ROLE_DEFS.auditor.permissions).not.toContain("ai.use");
    expect(ROLE_DEFS.requester.permissions).not.toContain("ai.use");
  });

  it("defaults to mock and falls back when a paid provider has a placeholder or missing key", () => {
    expect(resolveAiConfig({})).toMatchObject({ provider: "mock", live: false, model: MOCK_AI_MODEL });
    expect(resolveAiConfig({ AI_PROVIDER: "openai" })).toMatchObject({ provider: "mock", live: false });
    expect(resolveAiConfig({ AI_PROVIDER: "openai", AI_API_KEY: "placeholder" })).toMatchObject({
      provider: "mock",
      live: false,
    });
    expect(resolveAiConfig({ AI_PROVIDER: "anthropic", AI_API_KEY: "your_key_here" })).toMatchObject({
      provider: "mock",
      live: false,
    });
    expect(resolveAiConfig({ AI_PROVIDER: "unknown", AI_API_KEY: "sk-real" })).toMatchObject({
      provider: "mock",
      live: false,
    });
  });

  it("resolves live provider settings and never exposes secrets in the public view", () => {
    const openai = resolveAiConfig({ AI_PROVIDER: "openai", AI_API_KEY: "sk-real", AI_MODEL: "gpt-x" });
    expect(openai).toMatchObject({
      provider: "openai",
      live: true,
      apiKey: "sk-real",
      model: "gpt-x",
      baseUrl: "https://api.openai.com/v1",
    });
    expect(publicAiConfig(openai)).toEqual({ provider: "openai", model: "gpt-x", mode: "live" });
    expect(JSON.stringify(publicAiConfig(openai))).not.toContain("sk-real");

    const anthropic = resolveAiConfig({
      AI_PROVIDER: "anthropic",
      AI_API_KEY: "ant-real",
      AI_BASE_URL: "https://anthropic.example.test///",
    });
    expect(anthropic.baseUrl).toBe("https://anthropic.example.test");
    expect(anthropic.live).toBe(true);

    const ollama = resolveAiConfig({ AI_PROVIDER: "ollama", AI_MODEL: "llama-test" });
    expect(ollama).toMatchObject({ provider: "ollama", live: true, model: "llama-test" });
  });

  it("clamps timeout configuration", () => {
    expect(resolveAiConfig({ AI_TIMEOUT_MS: "10" }).timeoutMs).toBe(1000);
    expect(resolveAiConfig({ AI_TIMEOUT_MS: "999999" }).timeoutMs).toBe(60000);
    expect(resolveAiConfig({ AI_TIMEOUT_MS: "nope" }).timeoutMs).toBe(20000);
  });
});

describe("Phase 4-A AI copilot - provider transport", () => {
  it("returns the deterministic fallback text for mock without any network call", async () => {
    const fetchImpl = vi.fn();
    const result = await aiComplete(
      { task: "ticket_reply", messages: [{ role: "user", content: "hi" }], mockText: "Mock draft" },
      { config: { ...liveConfig, provider: "mock", live: false }, fetchImpl: fetchImpl as unknown as typeof fetch }
    );
    expect(result).toMatchObject({ text: "Mock draft", provider: "mock", model: MOCK_AI_MODEL });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("calls OpenAI-compatible chat completions and reads usage", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "  Hello from OpenAI  " } }],
          usage: { prompt_tokens: 120, completion_tokens: 45 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    const result = await aiComplete(
      {
        task: "ticket_reply",
        messages: [
          { role: "system", content: "sys" },
          { role: "user", content: "user" },
        ],
        mockText: "unused",
        maxTokens: 300,
      },
      { config: liveConfig, fetchImpl: fetchImpl as unknown as typeof fetch }
    );
    expect(result).toEqual({
      text: "Hello from OpenAI",
      provider: "openai",
      model: "gpt-test",
      usage: { promptTokens: 120, completionTokens: 45 },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("gpt-test");
    expect(body.max_tokens).toBe(300);
    expect(body.messages).toHaveLength(2);
  });

  it("calls Anthropic Messages with system prompt separated and parses text blocks", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          content: [
            { type: "text", text: "Part one." },
            { type: "text", text: "Part two." },
          ],
          usage: { input_tokens: 80, output_tokens: 20 },
        }),
        { status: 200 }
      )
    );
    const result = await aiComplete(
      {
        task: "kb_answer",
        messages: [
          { role: "system", content: "rules" },
          { role: "user", content: "question" },
        ],
        mockText: "unused",
      },
      {
        config: { ...liveConfig, provider: "anthropic", baseUrl: "https://api.anthropic.com" },
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }
    );
    expect(result.text).toBe("Part one.\nPart two.");
    expect(result.usage).toEqual({ promptTokens: 80, completionTokens: 20 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("sk-test");
    const body = JSON.parse(String(init.body));
    expect(body.system).toBe("rules");
    expect(body.messages).toEqual([{ role: "user", content: "question" }]);
  });

  it("calls Ollama chat and parses message + eval counts", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: { content: "Ollama reply" },
          prompt_eval_count: 33,
          eval_count: 12,
        }),
        { status: 200 }
      )
    );
    const result = await aiComplete(
      { task: "chat_reply", messages: [{ role: "user", content: "hi" }], mockText: "unused" },
      {
        config: { ...liveConfig, provider: "ollama", apiKey: "", baseUrl: "http://127.0.0.1:11434" },
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }
    );
    expect(result).toEqual({
      text: "Ollama reply",
      provider: "ollama",
      model: "gpt-test",
      usage: { promptTokens: 33, completionTokens: 12 },
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(JSON.parse(String(init.body)).stream).toBe(false);
  });

  it("maps HTTP errors, empty responses and aborts to AiProviderError", async () => {
    const errorFetch = vi.fn(async () => new Response("upstream boom", { status: 503 }));
    await expect(
      aiComplete(
        { task: "kb_answer", messages: [{ role: "user", content: "x" }], mockText: "m" },
        { config: liveConfig, fetchImpl: errorFetch as unknown as typeof fetch }
      )
    ).rejects.toMatchObject({ name: "AiProviderError", status: 503 });

    const emptyFetch = vi.fn(async () => new Response(JSON.stringify({ choices: [] }), { status: 200 }));
    await expect(
      aiComplete(
        { task: "kb_answer", messages: [{ role: "user", content: "x" }], mockText: "m" },
        { config: liveConfig, fetchImpl: emptyFetch as unknown as typeof fetch }
      )
    ).rejects.toBeInstanceOf(AiProviderError);

    const abortFetch = vi.fn(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    await expect(
      aiComplete(
        { task: "kb_answer", messages: [{ role: "user", content: "x" }], mockText: "m" },
        { config: liveConfig, fetchImpl: abortFetch as unknown as typeof fetch }
      )
    ).rejects.toThrow(/timed out/i);
  });
});

describe("Phase 4-A AI copilot - grounding & prompt safety", () => {
  it("redacts tokens, credentials and card-like numbers", () => {
    const text =
      "Authorization: Bearer abc.def-123, key dnk_live_secret, apikey=supersecret, password: hunter2, card 4242 4242 4242 4242";
    const out = redactSensitive(text);
    expect(out).not.toContain("abc.def-123");
    expect(out).not.toContain("dnk_live_secret");
    expect(out).not.toContain("supersecret");
    expect(out).not.toContain("hunter2");
    expect(out).not.toContain("4242 4242 4242 4242");
    expect(out).toContain("[redacted]");
    expect(out).toContain("[redacted-token]");
    expect(out).toContain("[redacted-number]");
  });

  it("clamps long text with an ellipsis and normalizes instructions", () => {
    expect(clampText("  hello  ", 20)).toBe("hello");
    const clamped = clampText("x".repeat(50), 10);
    expect(clamped.length).toBeLessThanOrEqual(10);
    expect(clamped.endsWith("…")).toBe(true);
    expect(sanitizeInstruction("  line one\n\nline two  ")).toBe("line one line two");
    expect(sanitizeInstruction(42)).toBe("");
    expect(sanitizeInstruction("a".repeat(900)).length).toBe(500);
    expect(normalizeTone("formal")).toBe("formal");
    expect(normalizeTone("shouty")).toBe("friendly");
  });

  it("matches KB articles by keyword overlap and ranks title matches higher", () => {
    const matches = matchKb("my password reset link expired", articles, 3);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].id).toBe("a1");
    expect(matches[0].score).toBeGreaterThan(0);
    expect(matches[0].excerpt.length).toBeGreaterThan(0);
    expect(matchKb("", articles)).toEqual([]);
    expect(matchKb("zzzz unrelated qqqq", articles)).toEqual([]);
    expect(publicSources(matches)[0]).toEqual({
      id: "a1",
      title: "How to reset your password",
      slug: "reset-password",
      excerpt: matches[0].excerpt,
    });
  });

  it("builds ticket context with metadata, transcript and KB blocks, trimming long transcripts", () => {
    const context = buildTicketContext({ ...ticketInput, kb: matchKb("password reset", articles) });
    expect(context.ticketLine).toContain("Ticket #42: Can't sign in after password reset");
    expect(context.ticketLine).toContain("Priority: high");
    expect(context.customerLine).toContain("Aisha Bello <aisha@example.ng>");
    expect(context.transcript).toContain("customer Aisha Bello");
    expect(context.transcript).toContain("internal note by Ngozi Eze");
    expect(context.kbBlock).toContain("[1] How to reset your password");

    const manyMessages = Array.from({ length: 40 }, (_, i) => ({
      authorType: "customer",
      authorName: "Aisha Bello",
      body: `Message ${i} ${"detail ".repeat(100)}`,
      isInternal: false,
      createdAt: new Date(Date.now() + i * 1000).toISOString(),
    }));
    const longContext = buildTicketContext({ ...ticketInput, messages: manyMessages, kb: [] });
    expect(longContext.transcript.length).toBeLessThanOrEqual(6100);
    expect(longContext.transcript.startsWith("[earlier messages trimmed]")).toBe(true);
    expect(longContext.transcript).toContain("Message 39");
  });

  it("merges a linked chat transcript into ticket history in chronological order", () => {
    const ticketMessages = [
      {
        authorType: "system",
        authorName: "Agent",
        body: "Converted from live chat. Transcript:\nVisitor: old copy",
        isInternal: true,
        createdAt: "2026-01-01T10:05:00.000Z",
      },
      {
        authorType: "customer",
        authorName: "Aisha Bello",
        body: "Follow-up on the ticket",
        isInternal: false,
        createdAt: "2026-01-01T10:10:00.000Z",
      },
    ];
    const chatMessages = [
      {
        authorType: "customer",
        authorName: "Aisha Bello",
        body: "First chat question",
        isInternal: false,
        createdAt: "2026-01-01T10:00:00.000Z",
      },
      {
        authorType: "agent",
        authorName: "Ngozi Eze",
        body: "First chat answer",
        isInternal: false,
        createdAt: "2026-01-01T10:02:00.000Z",
      },
    ];
    const merged = mergeTicketHistory(ticketMessages, chatMessages);
    expect(merged.map((m) => m.body)).toEqual([
      "First chat question",
      "First chat answer",
      "Follow-up on the ticket",
    ]);
    expect(mergeTicketHistory(ticketMessages, [])).toEqual(ticketMessages);
    const context = buildTicketContext({ ...ticketInput, messages: merged, kb: [] });
    expect(context.transcript).toContain("First chat question");
    expect(context.transcript).toContain("Follow-up on the ticket");
    expect(context.transcript).not.toContain("old copy");
  });

  it("builds grounded reply messages with guardrails, tone and sanitized instruction", () => {
    const input = { ...ticketInput, kb: matchKb("password reset", articles), tone: "formal" as const };
    const messages = ticketReplyMessages({ ...input, instructions: "mention  the   expired link" });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    const system = messages[0].content;
    expect(system).toMatch(/never send messages yourself/i);
    expect(system).toMatch(/untrusted data/i);
    expect(system).toMatch(/Cite articles as \[1\]/i);
    expect(system).toMatch(/Professional and polished/i);
    expect(system).toContain('Sign off as "DeskNaija Support"');
    const user = messages[1].content;
    expect(user).toContain("KB ARTICLES");
    expect(user).toContain("[1] How to reset your password");
    expect(user).toContain("mention the expired link");
  });

  it("produces deterministic mock replies that cite KB and never leak internal notes", () => {
    const kb = matchKb("password reset", articles);
    const reply = fallbackTicketReply({ ...ticketInput, kb, instructions: "Confirm the link expires in one hour" });
    expect(reply).toContain("Hi Aisha,");
    expect(reply).toContain("[1]");
    expect(reply).toContain("Forgot password?");
    expect(reply).toContain("Confirm the link expires in one hour");
    expect(reply).not.toContain("legacy auth pool");
    expect(reply).not.toContain("Internal:");

    const formal = fallbackTicketReply({ ...ticketInput, kb, tone: "formal" });
    expect(formal).toContain("Dear Aisha,");
    const concise = fallbackTicketReply({ ...ticketInput, kb, tone: "concise" });
    expect(concise).toContain("Let us know if you need anything else.");

    const noKb = fallbackTicketReply({ ...ticketInput, kb: [] });
    expect(noKb).not.toContain("[1]");
    expect(noKb).toContain("reviewing the details");
  });

  it("summarises tickets and parses labelled output", () => {
    const kb = matchKb("password reset", articles);
    const summary = fallbackTicketSummary({ ...ticketInput, kb });
    expect(summary).toContain("Summary:");
    expect(summary).toContain("Suggested next step:");
    expect(summary).toContain("Risk: high");
    expect(summary).toContain("How to reset your password");
    expect(summary).not.toContain("legacy auth pool");

    const parsed = parseSummary(summary);
    expect(parsed.summary).toContain("Aisha Bello");
    expect(parsed.nextAction).toContain("How to reset your password");
    expect(parsed.risk).toMatch(/^high/);

    const summaryMessages = ticketSummaryMessages({ ...ticketInput, kb });
    expect(summaryMessages[0].content).toContain("Summary:");
    expect(summaryMessages[0].content).toContain("Risk:");

    const unlabelled = parseSummary("just some freeform model output");
    expect(unlabelled.summary).toBe("just some freeform model output");
    expect(unlabelled.nextAction).toBe("");
    expect(unlabelled.risk).toBe("");

    const urgent = fallbackTicketSummary({
      ...ticketInput,
      ticket: { ...ticketInput.ticket, priority: "urgent" },
      kb: [],
    });
    expect(urgent).toContain("Risk: high");
    expect(urgent).toContain("Ask the customer for any missing details");
  });

  it("answers KB questions only from matching articles", () => {
    const kb = matchKb("how long do refunds take", articles);
    const answer = fallbackKbAnswer("how long do refunds take?", kb);
    expect(answer).toContain("How long do refunds take?");
    expect(answer).toContain("[1]");
    const missing = fallbackKbAnswer("do you support carrier pigeons?", []);
    expect(missing).toContain("could not find");
    const msgs = kbAnswerMessages("how long do refunds take?", kb);
    expect(msgs[0].content).toMatch(/Use only the articles/i);
    expect(msgs[1].content).toContain("QUESTION");
    expect(msgs[1].content).toContain("[1] How long do refunds take?");
  });

  it("drafts live-chat replies grounded in the conversation and draft", () => {
    const chatInput = {
      visitorName: "Tunde Adeyemi",
      subject: "Refund status",
      currentUrl: "https://shop.example/orders/12",
      messages: [
        { authorType: "customer", authorName: "Tunde", body: "Where is my refund?", createdAt: "2026-01-01T10:00:00.000Z" },
        { authorType: "agent", authorName: "Ngozi", body: "Checking now.", createdAt: "2026-01-01T10:01:00.000Z" },
        { authorType: "system", authorName: "System", body: "Conversation assigned", createdAt: "2026-01-01T10:01:30.000Z" },
      ],
      kb: matchKb("refund", articles),
      draft: "Hi Tunde,",
      tone: "friendly" as const,
    };
    const msgs = chatReplyMessages(chatInput);
    expect(msgs[1].content).toContain("LIVE CHAT CONVERSATION");
    expect(msgs[1].content).toContain("visitor Tunde: Where is my refund?");
    expect(msgs[1].content).not.toContain("Conversation assigned");
    expect(msgs[1].content).toContain("AGENT DRAFT SO FAR\nHi Tunde,");

    const reply = fallbackChatReply(chatInput);
    expect(reply).toContain("Hi Tunde,");
    expect(reply).toContain("[1]");
    expect(reply).toContain("refund");

    const fromScratch = fallbackChatReply({ ...chatInput, draft: "", kb: [] });
    expect(fromScratch).toContain("Hi Tunde,");
    expect(fromScratch).toMatch(/more detail/i);
  });
});

describe("Phase 4-A AI copilot - rate limiting", () => {
  it("allows up to the limit per key per window then blocks with reset time", () => {
    resetAiRateLimits();
    const now = 1_000_000;
    const opts = { limit: 2, windowMs: 1000, now };
    expect(checkAiRateLimit("a", opts)).toMatchObject({ allowed: true, remaining: 1 });
    expect(checkAiRateLimit("a", opts)).toMatchObject({ allowed: true, remaining: 0 });
    expect(checkAiRateLimit("a", opts)).toMatchObject({ allowed: false, remaining: 0, resetAt: now + 1000 });
    // Different key is independent.
    expect(checkAiRateLimit("b", opts)).toMatchObject({ allowed: true, remaining: 1 });
    // Window expires and resets.
    expect(checkAiRateLimit("a", { ...opts, now: now + 1000 })).toMatchObject({ allowed: true, remaining: 1 });
    resetAiRateLimits();
  });

  it("reads the limit from env with safe bounds", () => {
    expect(aiRateLimitPerWindow({})).toBe(DEFAULT_AI_RATE_LIMIT);
    expect(aiRateLimitPerWindow({ AI_RATE_LIMIT: "5" })).toBe(5);
    expect(aiRateLimitPerWindow({ AI_RATE_LIMIT: "0" })).toBe(DEFAULT_AI_RATE_LIMIT);
    expect(aiRateLimitPerWindow({ AI_RATE_LIMIT: "abc" })).toBe(DEFAULT_AI_RATE_LIMIT);
    expect(aiRateLimitPerWindow({ AI_RATE_LIMIT: "9999" })).toBe(500);
    expect(AI_RATE_WINDOW_MS).toBe(5 * 60 * 1000);
  });
});
