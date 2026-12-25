/**
 * Guided chat flows (SalesIQ-style decision-tree walkthroughs) for the public
 * widget. Each flow is a list of nodes keyed by id; options can jump to another
 * node or end/hand off to a human agent.
 */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  chatFlows,
  type ChatFlow,
  type ChatFlowNode,
  type ChatFlowNodeOption,
} from "@/lib/db/schema";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";

export const MAX_CHAT_FLOW_NODES = 30;
export const MAX_CHAT_FLOW_OPTIONS = 8;
export const MAX_CHAT_FLOW_TEXT = 1000;

export type ChatFlowInput = {
  name?: string;
  description?: string | null;
  welcomeMessage?: string | null;
  nodes?: unknown;
  isActive?: boolean;
  position?: number;
};

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Validate + normalise the node graph submitted by the flow builder. */
export function validateFlowNodes(raw: unknown): ChatFlowNode[] {
  if (!Array.isArray(raw)) throw new ServiceError(400, "Nodes must be a list");
  if (raw.length === 0)
    throw new ServiceError(400, "Add at least one flow node");
  if (raw.length > MAX_CHAT_FLOW_NODES)
    throw new ServiceError(
      400,
      `A flow can have at most ${MAX_CHAT_FLOW_NODES} nodes`,
    );

  const ids = new Set<string>();
  const nodes: ChatFlowNode[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object")
      throw new ServiceError(400, `Node ${i + 1} must be an object`);
    const r = item as Record<string, unknown>;
    let id = cleanText(r.id, 40)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!id) id = `node-${i + 1}`;
    if (ids.has(id)) throw new ServiceError(400, `Duplicate node id "${id}"`);
    ids.add(id);
    const message = cleanText(r.message, MAX_CHAT_FLOW_TEXT);
    if (!message) throw new ServiceError(400, `Node ${i + 1} needs a message`);
    const node: ChatFlowNode = { id, message };
    const title = cleanText(r.title, 120);
    if (title) node.title = title;
    if (r.terminal === true) node.terminal = true;
    if (r.handoff === true) node.handoff = true;

    if (r.options !== undefined && r.options !== null) {
      if (!Array.isArray(r.options))
        throw new ServiceError(400, `Node "${id}" options must be a list`);
      if (r.options.length > MAX_CHAT_FLOW_OPTIONS) {
        throw new ServiceError(
          400,
          `Node "${id}" can have at most ${MAX_CHAT_FLOW_OPTIONS} options`,
        );
      }
      const options: ChatFlowNodeOption[] = [];
      for (const optRaw of r.options) {
        if (!optRaw || typeof optRaw !== "object")
          throw new ServiceError(400, `Node "${id}" has an invalid option`);
        const o = optRaw as Record<string, unknown>;
        const label = cleanText(o.label, 120);
        if (!label)
          throw new ServiceError(
            400,
            `Node "${id}" has an option without a label`,
          );
        const action = cleanText(o.action, 20);
        const next = cleanText(o.next, 40) || null;
        const option: ChatFlowNodeOption = { label, next };
        if (action === "handoff" || action === "end" || action === "message")
          option.action = action;
        const reply = cleanText(o.reply, MAX_CHAT_FLOW_TEXT);
        if (reply) option.reply = reply;
        options.push(option);
      }
      if (options.length) node.options = options;
    }
    nodes.push(node);
  }

  // Every jump target must be a real node.
  for (const node of nodes) {
    for (const opt of node.options ?? []) {
      if (opt.next && !ids.has(opt.next)) {
        throw new ServiceError(
          400,
          `Node "${node.id}" links to unknown node "${opt.next}"`,
        );
      }
    }
  }
  return nodes;
}

function validateName(value: unknown): string {
  const name = cleanText(value, 150);
  if (name.length < 2)
    throw new ServiceError(400, "Flow name must be at least 2 characters");
  return name;
}

export async function listChatFlows(tenantId: string): Promise<ChatFlow[]> {
  return db
    .select()
    .from(chatFlows)
    .where(eq(chatFlows.tenantId, tenantId))
    .orderBy(asc(chatFlows.position), asc(chatFlows.createdAt));
}

export async function listActiveChatFlows(
  tenantId: string,
): Promise<ChatFlow[]> {
  return db
    .select()
    .from(chatFlows)
    .where(and(eq(chatFlows.tenantId, tenantId), eq(chatFlows.isActive, true)))
    .orderBy(asc(chatFlows.position), asc(chatFlows.createdAt));
}

export async function getChatFlow(
  tenantId: string,
  id: string,
): Promise<ChatFlow | null> {
  const [row] = await db
    .select()
    .from(chatFlows)
    .where(and(eq(chatFlows.id, id), eq(chatFlows.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

export async function createChatFlow(
  tenantId: string,
  actor: { userId: string; name: string },
  input: ChatFlowInput,
): Promise<ChatFlow> {
  const name = validateName(input.name);
  const nodes = validateFlowNodes(input.nodes ?? []);
  const [created] = await db
    .insert(chatFlows)
    .values({
      tenantId,
      name,
      description: cleanText(input.description, 500) || null,
      welcomeMessage: cleanText(input.welcomeMessage, 500) || null,
      nodes,
      isActive: input.isActive ?? true,
      position: Number.isFinite(input.position)
        ? Math.max(0, Math.trunc(input.position as number))
        : 0,
      createdBy: actor.userId,
    })
    .returning();
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "chat_flow.created",
    entityType: "chat_flow",
    entityId: created.id,
    details: { name, nodes: nodes.length },
  });
  return created;
}

export async function updateChatFlow(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
  input: ChatFlowInput,
): Promise<ChatFlow> {
  const existing = await getChatFlow(tenantId, id);
  if (!existing) throw new ServiceError(404, "Chat flow not found");
  const patch: Partial<typeof chatFlows.$inferInsert> = {
    updatedAt: new Date(),
  };
  const changed: string[] = [];
  if (input.name !== undefined) {
    const name = validateName(input.name);
    if (name !== existing.name) {
      patch.name = name;
      changed.push("name");
    }
  }
  if (input.description !== undefined) {
    const description = cleanText(input.description, 500) || null;
    if (description !== existing.description) {
      patch.description = description;
      changed.push("description");
    }
  }
  if (input.welcomeMessage !== undefined) {
    const welcomeMessage = cleanText(input.welcomeMessage, 500) || null;
    if (welcomeMessage !== existing.welcomeMessage) {
      patch.welcomeMessage = welcomeMessage;
      changed.push("welcomeMessage");
    }
  }
  if (input.nodes !== undefined) {
    const nodes = validateFlowNodes(input.nodes);
    if (JSON.stringify(nodes) !== JSON.stringify(existing.nodes)) {
      patch.nodes = nodes;
      changed.push("nodes");
    }
  }
  if (
    input.isActive !== undefined &&
    Boolean(input.isActive) !== existing.isActive
  ) {
    patch.isActive = Boolean(input.isActive);
    changed.push("isActive");
  }
  if (input.position !== undefined && Number.isFinite(input.position)) {
    const position = Math.max(0, Math.trunc(input.position));
    if (position !== existing.position) {
      patch.position = position;
      changed.push("position");
    }
  }
  if (!changed.length) return existing;
  const [updated] = await db
    .update(chatFlows)
    .set(patch)
    .where(and(eq(chatFlows.id, id), eq(chatFlows.tenantId, tenantId)))
    .returning();
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "chat_flow.updated",
    entityType: "chat_flow",
    entityId: id,
    details: { fields: changed },
  });
  return updated;
}

export async function deleteChatFlow(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
): Promise<void> {
  const existing = await getChatFlow(tenantId, id);
  if (!existing) throw new ServiceError(404, "Chat flow not found");
  await db
    .delete(chatFlows)
    .where(and(eq(chatFlows.id, id), eq(chatFlows.tenantId, tenantId)));
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "chat_flow.deleted",
    entityType: "chat_flow",
    entityId: id,
    details: { name: existing.name },
  });
}
