import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import { buildPrincipal } from "../src/access.js";
import type { SessionIdentity, SessionVerifier } from "../src/auth.js";
import { createRealtimeServer, type RealtimeServer } from "../src/realtime.js";
import type { Principal, PrincipalStore, TicketRef } from "../src/types.js";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const AGENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AGENT_A2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ADMIN_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const AGENT_B = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const T_UNASSIGNED_A = "10000000-0000-4000-8000-000000000001";
const T_OWN_A = "10000000-0000-4000-8000-000000000002";
const T_OTHER_A = "10000000-0000-4000-8000-000000000003";
const T_B = "20000000-0000-4000-8000-000000000001";
const INTERNAL_SECRET = "test-internal-secret-1234567890";

function makePrincipal(
  userId: string,
  tenantId: string,
  legacyRole: string,
): Principal {
  return buildPrincipal({
    userId,
    tenantId,
    name: userId,
    email: `${userId}@example.test`,
    legacyRole,
    roleKeys: [],
    rbacV2: false,
  })!;
}

const principals = new Map<string, Principal>(
  [
    makePrincipal(AGENT_A, TENANT_A, "agent"),
    makePrincipal(AGENT_A2, TENANT_A, "agent"),
    makePrincipal(ADMIN_A, TENANT_A, "admin"),
    makePrincipal(AGENT_B, TENANT_B, "agent"),
  ].map((principal) => [
    `${principal.userId}:${principal.tenantId}`,
    principal,
  ]),
);

const tickets = new Map<string, TicketRef>([
  [
    T_UNASSIGNED_A,
    { id: T_UNASSIGNED_A, tenantId: TENANT_A, assigneeId: null, status: "open" },
  ],
  [
    T_OWN_A,
    { id: T_OWN_A, tenantId: TENANT_A, assigneeId: AGENT_A, status: "open" },
  ],
  [
    T_OTHER_A,
    { id: T_OTHER_A, tenantId: TENANT_A, assigneeId: AGENT_A2, status: "open" },
  ],
  [
    T_B,
    { id: T_B, tenantId: TENANT_B, assigneeId: AGENT_B, status: "open" },
  ],
]);

const store: PrincipalStore = {
  async resolvePrincipal(userId, tenantId) {
    return principals.get(`${userId}:${tenantId}`) ?? null;
  },
  async findTicket(tenantId, ticketId) {
    const ticket = tickets.get(ticketId);
    return ticket && ticket.tenantId === tenantId ? ticket : null;
  },
};

const tokens: Record<string, SessionIdentity> = {
  "token-agent-a": { userId: AGENT_A, tenantId: TENANT_A },
  "token-agent-a2": { userId: AGENT_A2, tenantId: TENANT_A },
  "token-admin-a": { userId: ADMIN_A, tenantId: TENANT_A },
  "token-agent-b": { userId: AGENT_B, tenantId: TENANT_B },
};

// Mimics NextAuth's session lookup while exercising the worker's own
// principal reload + tenant check.
const verifier: SessionVerifier = {
  async verify(cookieHeader) {
    const match = /(?:^|;\s*)test_session=([^;]+)/.exec(cookieHeader ?? "");
    if (!match) return null;
    return tokens[decodeURIComponent(match[1])] ?? null;
  },
};

describe("realtime worker server", () => {
  let server: RealtimeServer;
  let baseUrl: string;
  let sockets: Socket[] = [];

  beforeEach(async () => {
    sockets = [];
    server = createRealtimeServer({
      store,
      verifier,
      internalSecret: INTERNAL_SECRET,
      allowedOrigins: [],
    });
    await server.listen(0, "127.0.0.1");
    const { port } = server.httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    for (const socket of sockets) socket.disconnect();
    sockets = [];
    await server.close();
  });

  function rawClient(token?: string): Socket {
    return createClient(baseUrl, {
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
      timeout: 2_000,
      ...(token ? { extraHeaders: { cookie: `test_session=${token}` } } : {}),
    });
  }

  async function connectReady(token: string): Promise<Socket> {
    return new Promise<Socket>((resolve, reject) => {
      const socket = rawClient(token);
      const timer = setTimeout(() => {
        socket.disconnect();
        reject(new Error("timed out waiting for ready"));
      }, 3_000);
      socket.once("connect_error", (error) => {
        clearTimeout(timer);
        socket.disconnect();
        reject(error);
      });
      socket.once("ready", () => {
        clearTimeout(timer);
        sockets.push(socket);
        resolve(socket);
      });
    });
  }

  function expectConnectError(token?: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const socket = rawClient(token);
      const timer = setTimeout(() => {
        socket.disconnect();
        reject(new Error("timed out waiting for connect_error"));
      }, 3_000);
      socket.once("connect", () => {
        clearTimeout(timer);
        socket.disconnect();
        reject(new Error("connection unexpectedly succeeded"));
      });
      socket.once("connect_error", (error) => {
        clearTimeout(timer);
        socket.disconnect();
        resolve(error.message);
      });
    });
  }

  function nextEvent<T = Record<string, unknown>>(
    socket: Socket,
    event: string,
    timeout = 1_500,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, onEvent);
        reject(new Error(`timed out waiting for ${event}`));
      }, timeout);
      const onEvent = (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      };
      socket.once(event, onEvent);
    });
  }

  function receivedWithin(socket: Socket, event: string, ms = 200): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        socket.off(event, onEvent);
        resolve(false);
      }, ms);
      const onEvent = () => {
        clearTimeout(timer);
        resolve(true);
      };
      socket.once(event, onEvent);
    });
  }

  async function subscribe(
    socket: Socket,
    ticketId: unknown,
  ): Promise<{ ok: boolean; error?: string; ticketId?: string }> {
    return new Promise((resolve) => {
      socket.emit("ticket:subscribe", ticketId, resolve);
    });
  }

  async function postEmit(
    body: unknown,
    options: { secret?: string; rawBody?: string; omitAuth?: boolean } = {},
  ): Promise<{ status: number; json: Record<string, unknown> }> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (!options.omitAuth) {
      headers.authorization = `Bearer ${options.secret ?? INTERNAL_SECRET}`;
    }
    const res = await fetch(`${baseUrl}/internal/emit`, {
      method: "POST",
      headers,
      body: options.rawBody ?? JSON.stringify(body),
    });
    let json: Record<string, unknown> = {};
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      json = {};
    }
    return { status: res.status, json };
  }

  it("rejects sockets with no cookie or an invalid session", async () => {
    expect(await expectConnectError()).toBe("UNAUTHORIZED");
    expect(await expectConnectError("not-a-real-token")).toBe("UNAUTHORIZED");
  });

  it("joins server-assigned staff rooms and isolates broadcasts by tenant and role", async () => {
    const agentA = await connectReady("token-agent-a");
    const adminA = await connectReady("token-admin-a");
    const agentB = await connectReady("token-agent-b");

    // Tenant broadcast: all staff in tenant A, nobody in tenant B.
    const staffA = nextEvent<{ ticketId: string }>(agentA, "ticket.created");
    const staffAdmin = nextEvent<{ ticketId: string }>(adminA, "ticket.created");
    const staffLeakB = receivedWithin(agentB, "ticket.created");
    expect(
      (
        await postEmit({
          target: { type: "tenant", tenantId: TENANT_A },
          event: "ticket.created",
          payload: { ticketId: T_UNASSIGNED_A },
        })
      ).status,
    ).toBe(200);
    expect((await staffA).ticketId).toBe(T_UNASSIGNED_A);
    expect((await staffAdmin).ticketId).toBe(T_UNASSIGNED_A);
    expect(await staffLeakB).toBe(false);

    // Monitor room: supervisors/admins only.
    const monitorAdmin = nextEvent<{ text: string }>(adminA, "notification.created");
    const monitorLeakAgent = receivedWithin(agentA, "notification.created");
    expect(
      (
        await postEmit({
          target: { type: "monitor", tenantId: TENANT_A },
          event: "notification.created",
          payload: { text: "unassigned ticket waiting" },
        })
      ).status,
    ).toBe(200);
    expect((await monitorAdmin).text).toBe("unassigned ticket waiting");
    expect(await monitorLeakAgent).toBe(false);

    // User room: only that user.
    const userAgent = nextEvent<{ text: string }>(agentA, "notification.created");
    const userLeakAdmin = receivedWithin(adminA, "notification.created");
    expect(
      (
        await postEmit({
          target: { type: "user", tenantId: TENANT_A, userId: AGENT_A },
          event: "notification.created",
          payload: { text: "assigned to you" },
        })
      ).status,
    ).toBe(200);
    expect((await userAgent).text).toBe("assigned to you");
    expect(await userLeakAdmin).toBe(false);
  });

  it("enforces ticket assignment and tenant boundaries on ticket rooms", async () => {
    const agentA = await connectReady("token-agent-a");
    const agentA2 = await connectReady("token-agent-a2");
    const adminA = await connectReady("token-admin-a");
    const agentB = await connectReady("token-agent-b");

    expect(await subscribe(agentA, T_OTHER_A)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await subscribe(agentA, T_B)).toEqual({
      ok: false,
      error: "NOT_FOUND",
    });
    expect(await subscribe(agentA, "not-a-ticket")).toEqual({
      ok: false,
      error: "INVALID_TICKET",
    });
    expect(await subscribe(agentA, T_UNASSIGNED_A)).toEqual({
      ok: true,
      ticketId: T_UNASSIGNED_A,
    });
    expect(await subscribe(agentA, T_OWN_A)).toEqual({
      ok: true,
      ticketId: T_OWN_A,
    });
    expect(await subscribe(adminA, T_OTHER_A)).toEqual({
      ok: true,
      ticketId: T_OTHER_A,
    });
    expect(await subscribe(agentB, T_B)).toEqual({ ok: true, ticketId: T_B });

    const ownMessage = nextEvent<{ text: string }>(agentA, "ticket.message");
    const otherAgentLeak = receivedWithin(agentA2, "ticket.message");
    const otherTenantLeak = receivedWithin(agentB, "ticket.message");
    expect(
      (
        await postEmit({
          target: { type: "ticket", tenantId: TENANT_A, ticketId: T_OWN_A },
          event: "ticket.message",
          payload: { text: "hello from WhatsApp" },
        })
      ).status,
    ).toBe(200);
    expect((await ownMessage).text).toBe("hello from WhatsApp");
    expect(await otherAgentLeak).toBe(false);
    expect(await otherTenantLeak).toBe(false);

    // Ticket room B reaches tenant B only.
    const tenantBMessage = nextEvent<{ text: string }>(agentB, "ticket.message");
    const tenantALeak = receivedWithin(agentA2, "ticket.message");
    expect(
      (
        await postEmit({
          target: { type: "ticket", tenantId: TENANT_B, ticketId: T_B },
          event: "ticket.message",
          payload: { text: "tenant B only" },
        })
      ).status,
    ).toBe(200);
    expect((await tenantBMessage).text).toBe("tenant B only");
    expect(await tenantALeak).toBe(false);

    // Supervisor follow of another agent's ticket.
    const adminUpdate = nextEvent<{ status: string }>(adminA, "ticket.updated");
    expect(
      (
        await postEmit({
          target: { type: "ticket", tenantId: TENANT_A, ticketId: T_OTHER_A },
          event: "ticket.updated",
          payload: { status: "pending" },
        })
      ).status,
    ).toBe(200);
    expect((await adminUpdate).status).toBe("pending");

    // Unsubscribe stops delivery.
    await new Promise<void>((resolve) => {
      agentA.emit("ticket:unsubscribe", T_OWN_A, () => resolve());
    });
    const afterUnsubscribe = receivedWithin(agentA, "ticket.message");
    await postEmit({
      target: { type: "ticket", tenantId: TENANT_A, ticketId: T_OWN_A },
      event: "ticket.message",
      payload: { text: "after unsubscribe" },
    });
    expect(await afterUnsubscribe).toBe(false);
  });

  it("protects and validates the internal emit endpoint", async () => {
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      ok: true,
      service: "desknaija-whatsapp-worker",
    });

    const validBody = {
      target: { type: "tenant", tenantId: TENANT_A },
      event: "ticket.created",
      payload: { ticketId: T_UNASSIGNED_A },
    };

    expect((await postEmit(validBody, { omitAuth: true })).status).toBe(401);
    expect((await postEmit(validBody, { secret: "wrong-secret" })).status).toBe(401);
    expect((await postEmit(validBody, { rawBody: "{not-json" })).status).toBe(400);
    expect(
      (
        await postEmit({
          ...validBody,
          event: "shell.command",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postEmit({
          ...validBody,
          target: { type: "tenant", tenantId: "not-a-uuid" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postEmit({
          ...validBody,
          target: {
            type: "ticket",
            tenantId: TENANT_A,
            ticketId: "30000000-0000-4000-8000-000000000009",
          },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await postEmit({
          ...validBody,
          target: { type: "ticket", tenantId: TENANT_A, ticketId: T_B },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await postEmit({
          ...validBody,
          payload: { blob: "x".repeat(70_000) },
        })
      ).status,
    ).toBe(413);

    const res = await postEmit(validBody);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      event: "ticket.created",
      room: `tenant:${TENANT_A}:staff`,
    });
  });
});
