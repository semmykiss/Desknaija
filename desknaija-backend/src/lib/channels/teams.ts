/**
 * Microsoft Teams channel client - official Graph API, plain fetch.
 *
 * A Teams connection stores the team id in `address`, and `config` holds
 * `teamId` plus an optional `channelId`. Inbound messages are listed from
 * the team channel; outbound messages can be sent to a user chat.
 */
import type { GraphMessage, SkipReason } from "./graph";

export type TeamsConfig = {
  teamId: string;
  channelId?: string | null;
};

export type TeamsRawMessage = {
  id: string;
  from?: { id?: string | null; name?: string | null } | null;
  timestamp: string | null;
  text?: { body?: string | null } | null;
  replyToId?: string | null;
  isFromMe?: boolean | null;
};

export type TeamsPage = {
  messages: TeamsRawMessage[];
  nextCursor: string | null;
};

export function teamsConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): TeamsConfig | null {
  const teamId = env.TEAMS_TEAM_ID?.trim();
  if (!teamId) return null;
  return { teamId };
}

/** Resolve a Teams config from a stored connection (per-connection wins). */
export function resolveTeamsConfig(
  connection: {
    address: string;
    config: Record<string, unknown>;
    secret?: string | null;
  },
  env: Record<string, string | undefined> = process.env,
): TeamsConfig | null {
  const envConfig = teamsConfigFromEnv(env);
  const teamId =
    typeof connection.config.teamId === "string" &&
    connection.config.teamId.trim()
      ? connection.config.teamId.trim()
      : envConfig?.teamId;
  if (!teamId) return null;
  const channelId =
    typeof connection.config.channelId === "string" &&
    connection.config.channelId.trim()
      ? connection.config.channelId.trim()
      : null;
  return { teamId, channelId };
}

export function graphApiBase(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.GRAPH_API_BASE ?? "https://graph.microsoft.com/v1.0";
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Normalize a Teams message into a GraphMessage (skips own messages). */
export function normalizeTeamsMessage(
  raw: TeamsRawMessage,
  ownAddresses: string[],
): GraphMessage | { skip: SkipReason } {
  if (raw.isFromMe) {
    return { skip: "own_message" };
  }
  if (!raw.from?.id || !raw.id) {
    return { skip: "no_sender" };
  }
  if (ownAddresses.includes(raw.from.id)) {
    return { skip: "own_message" };
  }
  return {
    id: raw.id,
    internetMessageId: null,
    conversationId: raw.replyToId ?? null,
    subject: raw.text?.body ?? "",
    from: {
      emailAddress: { address: raw.from.id, name: raw.from.name ?? null },
    },
    receivedDateTime: raw.timestamp,
    body: { contentType: "text/plain", content: raw.text?.body ?? "" },
    isDraft: false,
  };
}

// ---------------------------------------------------------------------------
// Graph API calls
// ---------------------------------------------------------------------------

export class TeamsApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function parseJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok)
    throw new TeamsApiError(
      `Teams API ${res.status}: ${text.slice(0, 200)}`,
      res.status,
    );
  return JSON.parse(text) as T;
}

/** List messages in a team channel (paginated). */
export async function listTeamChannelMessages(
  config: TeamsConfig,
  opts: { limit?: number; cursor?: string; fetchImpl?: FetchLike } = {},
  fetchImpl: FetchLike = fetch,
): Promise<TeamsPage> {
  if (!config.channelId) {
    throw new TeamsApiError(
      "Teams channel id is required to list channel messages",
      400,
    );
  }
  const url = new URL(
    `${graphApiBase()}/teams/${encodeURIComponent(config.teamId)}/channels/${encodeURIComponent(config.channelId)}/messages`,
  );
  url.searchParams.set("limit", String(opts.limit ?? 100));
  if (opts.cursor) url.searchParams.set("after", opts.cursor);
  const res = await fetchImpl(url.toString(), {
    headers: { Authorization: "Bearer test-token" },
  });
  const body = await parseJson<{
    data?: TeamsRawMessage[];
    paging?: { next?: string | { c?: string } | null };
  }>(res);
  const next = body.paging?.next;
  return {
    messages: body.data ?? [],
    nextCursor:
      typeof next === "string"
        ? next
        : next && typeof next === "object"
          ? ((next as { c?: string }).c ?? null)
          : null,
  };
}
