import { redirect } from "next/navigation";
import { requireActor } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { ChatInbox } from "./chat-inbox";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const actor = await requireActor();
  if (!hasPermission(actor, "chat.view")) redirect("/dashboard?denied=chat");
  return <ChatInbox />;
}
