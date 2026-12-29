import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from "node:http";
import { Server as SocketIOServer, type Socket } from "socket.io";
import {
  canJoinTicket,
  isRecord,
  isUuid,
  roomForEmitTarget,
  roomsForPrincipal,
  ticketRoom,
  type EmitTarget,
} from "./access.js";
import { authenticateSocket, type SessionVerifier } from "./auth.js";
import type { Principal, PrincipalStore } from "./types.js";

/** Events the internal publisher may send. Extend deliberately per phase. */
export const ALLOWED_REALTIME_EVENTS = [
  "ticket.created",
  "ticket.updated",
  "ticket.assigned",
  "ticket.message",
  "ticket.typing",
  "notification.created",
] as const;

const ALLOWED_EVENT_SET = new Set<string>(ALLOWED_REALTIME_EVENTS);
const MAX_BODY_BYTES = 64 * 1024;

export interface RealtimeDeps {
  store: PrincipalStore;
  verifier: SessionVerifier;
  internalSecret: string;
  /** Browser origins allowed to open a credentialed Socket.IO connection. */
  allowedOrigins?: string[];
}

export interface RealtimeServer {
  httpServer: HttpServer;
  io: SocketIOServer;
  listen(port: number, host?: string): Promise<void>;
  close(): Promise<void>;
}

type Ack = (response: {
  ok: boolean;
  error?: string;
  ticketId?: string;
}) => void;

class HttpError extends Error {
  status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>,
): void {
  if (res.writableEnded || res.headersSent) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readTextBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;

    req.on("data", (chunk: Buffer | string) => {
      if (tooLarge) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new HttpError(413, "PAYLOAD_TOO_LARGE"));
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", () => reject(new HttpError(400, "BODY_READ_FAILED")));
  });
}

function parseEmitTarget(value: unknown): EmitTarget {
  if (!isRecord(value)) throw new HttpError(400, "INVALID_TARGET");
  const { type, tenantId } = value;
  if (typeof tenantId !== "string" || !isUuid(tenantId)) {
    throw new HttpError(400, "INVALID_TARGET");
  }

  switch (type) {
    case "tenant":
    case "queue":
    case "monitor":
      return { type, tenantId };
    case "ticket": {
      const { ticketId } = value;
      if (typeof ticketId !== "string" || !isUuid(ticketId)) {
        throw new HttpError(400, "INVALID_TARGET");
      }
      return { type, tenantId, ticketId };
    }
    case "user": {
      const { userId } = value;
      if (typeof userId !== "string" || !isUuid(userId)) {
        throw new HttpError(400, "INVALID_TARGET");
      }
      return { type, tenantId, userId };
    }
    default:
      throw new HttpError(400, "INVALID_TARGET");
  }
}

function parseEmitRequest(body: unknown): {
  target: EmitTarget;
  event: string;
  payload: Record<string, unknown>;
} {
  if (!isRecord(body)) throw new HttpError(400, "INVALID_BODY");
  const { event, payload } = body;
  if (typeof event !== "string" || !ALLOWED_EVENT_SET.has(event)) {
    throw new HttpError(400, "INVALID_EVENT");
  }
  if (!isRecord(payload)) throw new HttpError(400, "INVALID_PAYLOAD");
  return { target: parseEmitTarget(body.target), event, payload };
}

function reply(ack: unknown, response: Parameters<Ack>[0]): void {
  if (typeof ack === "function") (ack as Ack)(response);
}

/**
 * Creates an authenticated Socket.IO server plus a tiny internal HTTP API.
 *
 * - Clients authenticate with the existing NextAuth session cookie.
 * - Room membership is assigned by the server, never accepted from the client.
 * - Agents may follow unassigned tickets or tickets assigned to them.
 * - Supervisors/admins may follow any ticket in their own tenant.
 * - `POST /internal/emit` is bearer-protected for the Next.js backend to
 *   publish events after its own REST authorization/transaction succeeds.
 */
export function createRealtimeServer(deps: RealtimeDeps): RealtimeServer {
  const io = new SocketIOServer({
    serveClient: false,
    cors: {
      origin:
        deps.allowedOrigins && deps.allowedOrigins.length > 0
          ? deps.allowedOrigins
          : false,
      credentials: true,
    },
  });

  io.use((socket, next) => {
    void authenticateSocket(socket.handshake.headers.cookie, {
      verifier: deps.verifier,
      store: deps.store,
    })
      .then((principal) => {
        if (!principal) {
          next(new Error("UNAUTHORIZED"));
          return;
        }
        socket.data.principal = principal;
        next();
      })
      .catch(() => next(new Error("UNAUTHORIZED")));
  });

  io.on("connection", (socket) => {
    const principal = socket.data.principal as Principal;
    const assignedRooms = roomsForPrincipal(principal);

    socket.on("ticket:subscribe", (ticketId: unknown, ack?: unknown) => {
      void handleTicketSubscribe(socket, principal, ticketId, ack);
    });

    socket.on("ticket:unsubscribe", (ticketId: unknown, ack?: unknown) => {
      if (typeof ticketId !== "string" || !isUuid(ticketId)) {
        reply(ack, { ok: false, error: "INVALID_TICKET" });
        return;
      }
      void Promise.resolve(
        socket.leave(ticketRoom(principal.tenantId, ticketId)),
      ).then(() => reply(ack, { ok: true, ticketId }));
    });

    void Promise.all(assignedRooms.map((room) => socket.join(room))).then(
      () => {
        socket.emit("ready", {
          userId: principal.userId,
          tenantId: principal.tenantId,
          supervisor: principal.isSupervisor,
        });
      },
    );
  });

  async function handleTicketSubscribe(
    socket: Socket,
    principal: Principal,
    ticketId: unknown,
    ack: unknown,
  ): Promise<void> {
    if (typeof ticketId !== "string" || !isUuid(ticketId)) {
      reply(ack, { ok: false, error: "INVALID_TICKET" });
      return;
    }
    try {
      const ticket = await deps.store.findTicket(
        principal.tenantId,
        ticketId,
      );
      if (!ticket || ticket.tenantId !== principal.tenantId) {
        reply(ack, { ok: false, error: "NOT_FOUND" });
        return;
      }
      if (!canJoinTicket(principal, ticket)) {
        reply(ack, { ok: false, error: "FORBIDDEN" });
        return;
      }
      await socket.join(ticketRoom(principal.tenantId, ticketId));
      reply(ack, { ok: true, ticketId });
    } catch {
      reply(ack, { ok: false, error: "UNAVAILABLE" });
    }
  }

  async function handleHttp(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const url = new URL(req.url ?? "/", "http://worker.local");

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "desknaija-whatsapp-worker",
      });
      return;
    }

    if (url.pathname !== "/internal/emit") {
      sendJson(res, 404, { ok: false, error: "NOT_FOUND" });
      return;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      sendJson(res, 405, { ok: false, error: "METHOD_NOT_ALLOWED" });
      return;
    }

    const authHeader = req.headers.authorization;
    const expected = `Bearer ${deps.internalSecret}`;
    if (typeof authHeader !== "string" || !safeEqual(authHeader.trim(), expected)) {
      sendJson(res, 401, { ok: false, error: "UNAUTHORIZED" });
      return;
    }

    const raw = await readTextBody(req, MAX_BODY_BYTES);
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "INVALID_JSON");
    }
    const { target, event, payload } = parseEmitRequest(decoded);

    if (target.type === "ticket") {
      const ticket = await deps.store.findTicket(target.tenantId, target.ticketId);
      if (!ticket) throw new HttpError(404, "TICKET_NOT_FOUND");
    }

    const room = roomForEmitTarget(target);
    io.to(room).emit(event, payload);
    sendJson(res, 200, { ok: true, room, event });
  }

  const httpServer = createServer((req, res) => {
    void handleHttp(req, res).catch((error: unknown) => {
      const status = error instanceof HttpError ? error.status : 500;
      const code =
        error instanceof HttpError ? error.message : "INTERNAL_ERROR";
      sendJson(res, status, { ok: false, error: code });
    });
  });
  io.attach(httpServer);

  let closed = false;

  return {
    httpServer,
    io,
    listen(port, host = "127.0.0.1") {
      return new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => {
          httpServer.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          httpServer.off("error", onError);
          resolve();
        };
        httpServer.once("error", onError);
        httpServer.once("listening", onListening);
        httpServer.listen(port, host);
      });
    },
    async close() {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve) => {
        try {
          io.close(() => resolve());
        } catch {
          resolve();
        }
      });
      if (httpServer.listening) {
        await new Promise<void>((resolve) => {
          httpServer.close(() => resolve());
        });
      }
    },
  };
}
