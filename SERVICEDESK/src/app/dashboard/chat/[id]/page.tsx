import { requirePermission } from "@/lib/authz/actor";
import { canAccessConversation } from "@/lib/authz/chat";
import { getConversation, listMessages } from "@/lib/services/chat";
import { ChatWindow } from "@/components/chat-window";
import { isUuid } from "@/lib/authz/actor";
import { notFound } from "next/navigation";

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

  const messages = await listMessages({ tenantId: actor.tenantId, conversationId: id, limit: 200 });

  return (
    <ChatWindow
      conversation={conversation}
      messages={messages}
      currentUser={{ id: actor.userId, name: actor.name }}
    />
  );
}
