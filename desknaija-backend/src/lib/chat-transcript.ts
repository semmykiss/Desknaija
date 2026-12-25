/**
 * Live-chat transcript formatting for converted tickets (pure, no DB).
 *
 * A converted chat is stored as one internal system message so the ticket
 * keeps a self-contained snapshot for export and AI grounding. The body uses
 * a small, human-readable block format with an explicit role, author and
 * timestamp per turn; the ticket view parses it back into chat bubbles.
 */

export const CHAT_TRANSCRIPT_PREFIX = "Converted from live chat. Transcript:";

export type ChatTranscriptRole = "customer" | "agent" | "system" | "unknown";

export type ChatTranscriptEntry = {
  role: ChatTranscriptRole;
  name: string;
  body: string;
  at: string | null;
};

export type TranscriptSourceMessage = {
  authorType: string;
  authorName: string;
  body: string;
  createdAt: Date | string;
};

const ROLE_LABELS: Record<ChatTranscriptRole, string> = {
  customer: "Customer",
  agent: "Agent",
  system: "System",
  unknown: "Participant",
};

const ROLE_BY_AUTHOR: Record<string, ChatTranscriptRole> = {
  customer: "customer",
  agent: "agent",
  system: "system",
};

const HEADER_PATTERN =
  /^\[(Customer|Agent|System|Participant)\]\s+(.*?)\s+\(([^)]*)\):\s*$/;
const ROLE_BY_LABEL: Record<string, ChatTranscriptRole> = {
  Customer: "customer",
  Agent: "agent",
  System: "system",
  Participant: "unknown",
};

function isoOf(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString();
}

/** Serialize chat turns into the stored transcript body. */
export function formatChatTranscript(
  messages: TranscriptSourceMessage[],
): string {
  const blocks = messages.map((m) => {
    const role = ROLE_BY_AUTHOR[m.authorType] ?? "unknown";
    const name = (m.authorName || ROLE_LABELS[role]).trim();
    const at = isoOf(m.createdAt);
    const header = `[${ROLE_LABELS[role]}] ${name}${at ? ` (${at})` : ""}:`;
    return `${header}\n${m.body}`;
  });
  return `${CHAT_TRANSCRIPT_PREFIX}\n${blocks.join("\n\n")}`;
}

export function isChatTranscriptBody(body: string): boolean {
  return body.startsWith(CHAT_TRANSCRIPT_PREFIX);
}

function parseLegacyEntries(text: string): ChatTranscriptEntry[] {
  // Older conversions stored "Name: message" lines with no role or timestamp.
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(":");
      if (idx <= 0)
        return {
          role: "unknown" as const,
          name: "Participant",
          body: line,
          at: null,
        };
      return {
        role: "unknown" as const,
        name: line.slice(0, idx).trim(),
        body: line.slice(idx + 1).trim(),
        at: null,
      };
    });
}

/**
 * Parse a stored transcript body into turns. Returns an empty list when the
 * body is not a chat transcript so callers can fall back to a plain message.
 */
export function parseChatTranscript(body: string): ChatTranscriptEntry[] {
  if (!isChatTranscriptBody(body)) return [];
  const rest = body.slice(CHAT_TRANSCRIPT_PREFIX.length).replace(/^\r?\n/, "");
  if (!rest.trim()) return [];

  const lines = rest.split(/\r?\n/);
  const entries: ChatTranscriptEntry[] = [];
  let current: ChatTranscriptEntry | null = null;
  let currentLines: string[] = [];

  const flush = () => {
    if (!current) return;
    current.body = currentLines.join("\n").trim();
    if (current.body || current.name) entries.push(current);
    current = null;
    currentLines = [];
  };

  for (const line of lines) {
    const match = HEADER_PATTERN.exec(line);
    if (match) {
      flush();
      const at = match[3].trim();
      current = {
        role: ROLE_BY_LABEL[match[1]] ?? "unknown",
        name:
          match[2].trim() || ROLE_LABELS[ROLE_BY_LABEL[match[1]] ?? "unknown"],
        body: "",
        at: at || null,
      };
      continue;
    }
    if (current) currentLines.push(line);
  }
  flush();

  if (entries.length) return entries;
  return parseLegacyEntries(rest);
}
