import { requirePermission } from "@/lib/authz/actor";
import { canAccessConversation } from "@/lib/authz/chat";
import { getConversation, listMessages } from "@/lib/services/chat";
import { listAgentOptions } from "@/lib/services/tickets";
import { listResources } from "@/lib/services/resources";
import { ChatWindow } from "@/components/chat-window";
import { isUuid } from "@/lib/authz/actor";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { isFeatureEnabled } from "@/lib/features";
import { hasPermission } from "@/lib/authz/policy";

export default async function ChatConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requirePermission("chat.view");
  if (!isUuid(id)) notFound();

  const conversation = await getConversation({ tenantId: actor.tenantId, id });
  if (!conversation) notFound();
  if (!canAccessConversation(actor, conversation.conversation)) notFound();

  const canManage = hasPermission(actor, "chat.manage");
  const [tenantRow, messages, agentRows, cannedRows] = await Promise.all([
    db
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(and(eq(tenants.id, actor.tenantId)))
      .limit(1)
      .then((rows) => rows[0]),
    listMessages({ tenantId: actor.tenantId, conversationId: id, limit: 200 }),
    listAgentOptions(actor.tenantId),
    listResources("canned-replies", actor),
  ]);
  const aiEnabled =
    isFeatureEnabled("aiCopilot", tenantRow?.settings) &&
    hasPermission(actor, "ai.use") &&
    hasPermission(actor, "chat.reply");

  return (
    <ChatWindow
      key={id}
      conversation={conversation}
      messages={messages}
      currentUser={{ id: actor.userId, name: actor.name }}
      aiEnabled={aiEnabled}
      agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
      cannedReplies={(cannedRows as any[]).map((c) => ({
        id: c.id,
        title: c.title,
        shortcut: c.shortcut,
        body: c.body,
      }))}
    />
  );
}
