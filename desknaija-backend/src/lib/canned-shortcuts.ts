/**
 * Pure helpers for `/shortcut` canned-reply expansion (no React/DOM imports).
 */

export type CannedShortcutItem = {
  id: string;
  title: string;
  shortcut?: string | null;
  body: string;
};

export type SlashToken = {
  /** Index of the leading "/" in the input value. */
  start: number;
  /** Caret index (exclusive end of the token). */
  end: number;
  /** Text typed after "/" (lower-cased). */
  query: string;
};

export type MessageTemplateContext = Record<string, string | null | undefined>;

const TEMPLATE_TOKEN = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

/**
 * Fill `{{variable}}` placeholders in a canned reply / message template.
 * Unknown or empty variables are left untouched so agents can see and fix
 * anything the composer could not resolve.
 */
export function renderMessageTemplate(
  template: string,
  context: MessageTemplateContext,
): string {
  return template.replace(TEMPLATE_TOKEN, (match, key: string) => {
    const raw = context[key];
    if (raw === undefined || raw === null) return match;
    const value = String(raw).trim();
    return value ? value : match;
  });
}

/** Shortcut stored as a clean lower-case command starting with "/". */
export function normalizeShortcut(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!cleaned) return "";
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

/**
 * Find the slash command currently being typed at the caret. A command starts
 * at the beginning of the input or after whitespace and runs to the caret.
 */
export function findSlashCommand(
  value: string,
  caret: number,
): SlashToken | null {
  const pos = Math.max(0, Math.min(caret, value.length));
  const before = value.slice(0, pos);
  const match = /(?:^|\s)(\/\S*)$/.exec(before);
  if (!match) return null;
  const command = match[1];
  return {
    start: pos - command.length,
    end: pos,
    query: command.slice(1).toLowerCase(),
  };
}

/** Rank matches by exact shortcut, shortcut prefix, then title/body hints. */
export function filterCannedReplies(
  replies: CannedShortcutItem[],
  query: string,
  limit = 8,
): CannedShortcutItem[] {
  const q = query.trim().toLowerCase();
  const scored: Array<{ item: CannedShortcutItem; rank: number }> = [];
  for (const item of replies) {
    if (!item.body) continue;
    const shortcut = normalizeShortcut(item.shortcut);
    const key = shortcut.slice(1);
    const title = item.title.toLowerCase();
    let rank = -1;
    if (!q) {
      rank = shortcut ? 1 : 2;
    } else if (shortcut && key === q) {
      rank = 0;
    } else if (shortcut && key.startsWith(q)) {
      rank = 1;
    } else if (title.startsWith(q)) {
      rank = 2;
    } else if (shortcut && key.includes(q)) {
      rank = 3;
    } else if (title.includes(q)) {
      rank = 4;
    }
    if (rank >= 0) scored.push({ item, rank });
  }
  return scored
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((s) => s.item);
}

/** Return the canned reply whose shortcut exactly matches `query`. */
export function findExactShortcut(
  replies: CannedShortcutItem[],
  query: string,
): CannedShortcutItem | null {
  const needle = `/${query.replace(/^\/+/, "").toLowerCase()}`;
  if (needle === "/") return null;
  return (
    replies.find(
      (r) => r.body && normalizeShortcut(r.shortcut) === needle,
    ) ?? null
  );
}

type Replacement = { value: string; caret: number };

/** Replace the slash token with the canned reply body. */
export function applyCannedReply(
  value: string,
  token: Pick<SlashToken, "start" | "end">,
  body: string,
): Replacement {
  const before = value.slice(0, token.start);
  const after = value.slice(token.end);
  return { value: `${before}${body}${after}`, caret: before.length + body.length };
}

/**
 * When the user finishes an exact shortcut with whitespace (e.g. "/thanks "),
 * expand it in place. Returns the replacement plus updated caret, or null.
 */
export function autoExpandShortcut(
  replies: CannedShortcutItem[],
  nextValue: string,
  caret: number,
): Replacement | null {
  if (caret <= 0) return null;
  const typed = nextValue[caret - 1];
  if (typed !== " " && typed !== "\n" && typed !== "\t") return null;
  const beforeSpace = nextValue.slice(0, caret - 1);
  const token = findSlashCommand(beforeSpace, beforeSpace.length);
  if (!token) return null;
  const exact = findExactShortcut(replies, token.query);
  if (!exact) return null;
  // Drop the typed whitespace as well as the token so the body stands alone.
  return applyCannedReply(nextValue, { start: token.start, end: caret }, exact.body);
}
