/**
 * Ticket notifications for incoming tickets and customer replies (live server).
 *
 * Opt-in: `RBAC_E2E=1 RBAC_BASE_URL=http://localhost:3001 npx vitest run tests/ticket-notifications-http.test.ts`
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "./http-client";

const PASSWORD = "password123!";
const run = process.env.RBAC_E2E === "1" ? describe : describe.skip;
const BASE = (process.env.RBAC_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const email = (name: string) => `${name}.${suffix}@example.test`;

async function notifications(client: Client) {
  const res = await client.get("/api/notifications");
  if (res.status !== 200) throw new Error(`Notification list failed (${res.status})`);
  return (res.body.items ?? []) as Array<{ title: string; body: string | null; type: string; link: string | null }>;
}

run("incoming ticket notifications (live server)", () => {
  const S: Record<string, any> = {};

  beforeAll(async () => {
    S.owner = new Client("notify-owner", BASE);
    const signup = await S.owner.post("/api/auth/signup", {
      company: `Notify ${suffix}`,
      name: "Notify Owner",
      email: email("owner"),
      password: PASSWORD,
    });
    expect(signup.status).toBe(201);
    await S.owner.login(email("owner"), PASSWORD);

    S.agent = new Client("notify-agent", BASE);
    const invite = await S.owner.post("/api/agents/invite", {
      name: "Notify Agent",
      email: email("agent"),
      roleKey: "agent",
      scopeType: "tenant",
    });
    expect(invite.status).toBe(201);
    const token = String(invite.body.link).split("/invite/")[1];
    const accept = await S.agent.post(`/api/invite/${token}`, { name: "Notify Agent", password: PASSWORD });
    expect(accept.status).toBe(201);
    await S.agent.login(email("agent"), PASSWORD);

    const members = await S.owner.get("/api/org/members");
    expect(members.status).toBe(200);
    S.agentId = (members.body.members as any[]).find((m) => m.email === email("agent"))?.id;
    expect(S.agentId).toBeTruthy();
  });

  it("notifies the assignee of a newly assigned ticket and the whole visible team on a customer reply", async () => {
    const created = await S.owner.post("/api/tickets", {
      subject: `Incoming assigned ticket ${suffix}`,
      body: "Please help me with this order.",
      channel: "portal",
      assigneeId: S.agentId,
    });
    expect(created.status).toBe(201);
    const ticket = created.body.ticket;
    expect(ticket.assigneeId).toBe(S.agentId);

    // Assigned ticket: the assignee still receives the "New ticket" alert.
    const agentNotes = await notifications(S.agent);
    const newForAgent = agentNotes.find((n) => n.title === `New ticket #${ticket.number}`);
    expect(newForAgent).toBeTruthy();
    expect(newForAgent?.link).toBe(`/dashboard/tickets/${ticket.id}`);

    // Customer reply through the portal: both the assignee and the workspace
    // owner (who is not the assignee) get a notification.
    const reply = await S.agent.raw(`/api/portal/tickets/${ticket.id}/reply`, {
      method: "POST",
      body: { token: ticket.portalToken, body: "Any update on this?" },
    });
    expect(reply.status).toBe(201);

    const ownerNotes = await notifications(S.owner);
    const replyForOwner = ownerNotes.find((n) => n.title === `New reply: #${ticket.number}`);
    expect(replyForOwner).toBeTruthy();
    expect(replyForOwner?.link).toBe(`/dashboard/tickets/${ticket.id}`);

    const updatedAgentNotes = await notifications(S.agent);
    expect(updatedAgentNotes.some((n) => n.title === `New reply: #${ticket.number}`)).toBe(true);
  });
});
