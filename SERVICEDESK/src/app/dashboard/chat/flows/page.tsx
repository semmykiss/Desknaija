import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { listChatFlows } from "@/lib/services/chat-flows";
import { PageHeader } from "@/components/page-header";
import {
  ChatFlowsManager,
  type ChatFlowRecord,
} from "@/components/chat-flows-manager";
import {
  GitBranch,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

export default async function ChatFlowsPage() {
  const actor = await requirePermission("chat.view");
  const canManage =
    hasPermission(actor, "chat.manage") && hasTenantScope(actor, "chat.manage");
  const flows = await listChatFlows(actor.tenantId);

  const records: ChatFlowRecord[] = flows.map((f) => ({
    id: f.id,
    name: f.name,
    description: f.description,
    welcomeMessage: f.welcomeMessage,
    isActive: f.isActive,
    position: f.position,
    nodes: f.nodes ?? [],
    updatedAt: f.updatedAt.toISOString(),
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Chat Flows"
        subtitle="Guided chat walkthroughs, instant answers and agent handoff for the website widget"
        icon={<GitBranch className="h-5 w-5" />}
      />
      <ChatFlowsManager flows={records} canManage={canManage} />
    </div>
  );
}
