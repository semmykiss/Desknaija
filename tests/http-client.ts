/**
 * Shared cookie-aware HTTP client for the live-server test suites
 * (tests/rbac-http.test.ts, tests/sla-http.test.ts).
 */
export class Client {
  cookies = new Map<string, string>();
  label: string;
  base: string;
  constructor(label: string, base = process.env.RBAC_BASE_URL || "http://localhost:3000") {
    this.label = label;
    this.base = base;
  }
  private store(res: Response) {
    const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      if (i > -1) this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
  }
  private cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  async raw(path: string, opts: { method?: string; body?: unknown; formData?: FormData; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    const cookie = this.cookieHeader();
    if (cookie) headers.cookie = cookie;
    let body: BodyInit | undefined;
    if (opts.formData !== undefined) {
      // Let fetch set the multipart boundary itself.
      body = opts.formData;
    } else if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(this.base + path, { method: opts.method ?? "GET", headers, body, redirect: "manual" });
    this.store(res);
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text.slice(0, 300) };
    }
    return { status: res.status, body: json };
  }
  get(path: string) {
    return this.raw(path);
  }
  post(path: string, body?: unknown) {
    return this.raw(path, { method: "POST", body: body ?? {} });
  }
  patch(path: string, body: unknown) {
    return this.raw(path, { method: "PATCH", body });
  }
  put(path: string, body: unknown) {
    return this.raw(path, { method: "PUT", body });
  }
  del(path: string) {
    return this.raw(path, { method: "DELETE" });
  }
  upload(path: string, fileName: string, data: string | ArrayBuffer, mimeType = "text/plain") {
    const fd = new FormData();
    fd.append("file", new Blob([data], { type: mimeType }), fileName);
    return this.raw(path, { method: "POST", formData: fd });
  }
  async login(email: string, password: string, totpCode?: string) {
    const csrf = await this.get("/api/auth/csrf");
    const fields: Record<string, string> = { csrfToken: csrf.body.csrfToken, email, password };
    if (totpCode) fields.totpCode = totpCode;
    const form = new URLSearchParams(fields);
    const res = await fetch(this.base + "/api/auth/callback/credentials", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: this.cookieHeader() },
      body: form,
      redirect: "manual",
    });
    this.store(res);
    // Verify the session is real.
    const session = await this.get("/api/auth/session");
    if (!session.body?.user?.email) throw new Error(`Login failed for ${email}: ${JSON.stringify(session.body)}`);
    return session.body;
  }
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
