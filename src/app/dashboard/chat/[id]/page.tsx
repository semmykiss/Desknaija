import { requireUser } from "@/lib/auth/session";
import { getConversation, listMessages } from "@/lib/services/chat";
import { ChatWindow } from "@/components/chat-window";

export default async function ChatConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();

  const conversation = await getConversation({ tenantId: user.tenantId, id });
  if (!conversation) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">
          <h2 className="text-lg font-semibold">Conversation not found</h2>
          <p className="text-sm text-muted-foreground">The chat conversation does not exist or you don't have access.</p>
        </div>
      </div>
    );
  }

  const messages = await listMessages({ tenantId: user.tenantId, conversationId: id, limit: 200 });

  return (
    <ChatWindow
      conversation={conversation}
      messages={messages}
      currentUser={{ id: user.id, name: user.name }}
    />
  );
}