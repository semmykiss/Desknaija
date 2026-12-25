/**
 * Pure helpers for live-chat quoted replies and conversation forks.
 *
 * Kept free of DB imports so the validation rules and cut-off/remapping logic
 * can be unit-tested without a server or database.
 */

export type ChatReplyTarget = {
  id: string;
  authorType: string;
  authorName: string;
  body: string;
  isInternal?: boolean | null;
};

export type ChatReplyPreview = {
  id: string;
  authorType: string;
  authorName: string;
  body: string;
  isInternal: boolean;
};

export function buildReplyPreview(source: ChatReplyTarget): ChatReplyPreview {
  return {
    id: source.id,
    authorType: source.authorType,
    authorName: source.authorName,
    body: source.body,
    isInternal: Boolean(source.isInternal),
  };
}

export type ReplyTargetCheck = { ok: true } | { ok: false; error: string };

/**
 * A customer-visible reply must never quote a staff-only note, and system
 * entries are not user messages. Internal notes may quote other internal
 * notes so agents can discuss a specific transcript line privately.
 */
export function validateReplyTarget(
  target: ChatReplyTarget | null | undefined,
  options: { isInternal: boolean },
): ReplyTargetCheck {
  if (!target)
    return { ok: false, error: "Reply target not found in this conversation" };
  if (target.authorType === "system") {
    return { ok: false, error: "Cannot reply to a system message" };
  }
  if (Boolean(target.isInternal) && !options.isInternal) {
    return {
      ok: false,
      error: "Cannot quote an internal note in a customer-visible reply",
    };
  }
  return { ok: true };
}

export type ForkSelection<T> =
  { ok: true; messages: T[] } | { ok: false; error: string };

/**
 * Select the original transcript up to and including `messageId`. With no
 * message id the whole conversation is forked. The target must belong to the
 * source conversation (the caller passes messages already filtered by it).
 */
export function resolveForkMessages<T extends { id: string }>(
  messages: T[],
  messageId?: string | null,
): ForkSelection<T> {
  if (!messageId) return { ok: true, messages: messages.slice() };
  const index = messages.findIndex((m) => m.id === messageId);
  if (index === -1)
    return { ok: false, error: "Message not found in this conversation" };
  return { ok: true, messages: messages.slice(0, index + 1) };
}

/**
 * Copied messages get fresh ids, so quoted-reply links must be remapped to the
 * copy inside the forked conversation (or dropped when the target fell outside
 * the copied slice).
 */
export function remapReplyTarget(
  oldReplyToId: string | null | undefined,
  idMap: ReadonlyMap<string, string>,
): string | null {
  if (!oldReplyToId) return null;
  return idMap.get(oldReplyToId) ?? null;
}
