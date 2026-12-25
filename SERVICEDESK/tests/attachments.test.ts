/**
 * Phase 1c — attachment policy (pure logic, no DB or filesystem).
 */
import { describe, expect, it } from "vitest";
import { decideUpload, decideScanOutcome, safeDiskName, buildStorageKey, maxAttachmentBytes } from "@/lib/services/attachments";

describe("decideUpload", () => {
  const MB = 1024 * 1024;

  it("accepts allowed extensions with matching MIME", () => {
    expect(decideUpload({ fileName: "invoice.pdf", sizeBytes: 1024, mimeType: "application/pdf", maxBytes: 10 * MB })).toEqual({ ok: true, extension: ".pdf" });
    expect(decideUpload({ fileName: "photo.JPG", sizeBytes: 1024, mimeType: "image/jpeg", maxBytes: 10 * MB })).toEqual({ ok: true, extension: ".jpg" });
  });

  it("accepts generic octet-stream MIME when the extension is allowed", () => {
    expect(decideUpload({ fileName: "sheet.xlsx", sizeBytes: 1024, mimeType: "application/octet-stream", maxBytes: 10 * MB })).toEqual({ ok: true, extension: ".xlsx" });
  });

  it("rejects disallowed extensions regardless of MIME", () => {
    const res = decideUpload({ fileName: "payload.exe", sizeBytes: 1024, mimeType: "application/octet-stream", maxBytes: 10 * MB });
    expect(res).toEqual({ ok: false, error: "File type is not allowed", status: 400 });
    const script = decideUpload({ fileName: "run.sh", sizeBytes: 1024, mimeType: "text/x-sh", maxBytes: 10 * MB });
    expect(script.ok).toBe(false);
  });

  it("rejects MIME that contradicts the extension", () => {
    const res = decideUpload({ fileName: "doc.pdf", sizeBytes: 1024, mimeType: "image/png", maxBytes: 10 * MB });
    expect(res).toEqual({ ok: false, error: "File type does not match its extension", status: 400 });
  });

  it("rejects empty, missing and over-long names", () => {
    expect(decideUpload({ fileName: "", sizeBytes: 10, mimeType: "", maxBytes: 10 * MB }).ok).toBe(false);
    expect(decideUpload({ fileName: "a".repeat(256) + ".pdf", sizeBytes: 10, mimeType: "application/pdf", maxBytes: 10 * MB }).ok).toBe(false);
  });

  it("rejects empty files and enforces the size limit", () => {
    expect(decideUpload({ fileName: "a.txt", sizeBytes: 0, mimeType: "text/plain", maxBytes: 10 * MB }).ok).toBe(false);
    const big = decideUpload({ fileName: "a.txt", sizeBytes: 2 * MB, mimeType: "text/plain", maxBytes: MB });
    expect(big).toEqual({ ok: false, error: "File is larger than the 1 MB limit", status: 413 });
  });
});

describe("decideScanOutcome", () => {
  it("maps scanner exit codes", () => {
    expect(decideScanOutcome(0)).toEqual({ status: "clean" });
    expect(decideScanOutcome(1)).toEqual({ status: "infected", detail: "The scanner reported a threat" });
    expect(decideScanOutcome(2)).toMatchObject({ status: "failed" });
    expect(decideScanOutcome(null)).toMatchObject({ status: "failed" });
    expect(decideScanOutcome(null, "SIGKILL")).toMatchObject({ status: "failed", detail: expect.stringContaining("SIGKILL") });
  });
});

describe("safeDiskName and storage keys", () => {
  it("strips path traversal and unsafe characters", () => {
    // basename() drops directory segments entirely — traversal can never escape.
    expect(safeDiskName("../../etc/passwd")).toBe("passwd");
    expect(safeDiskName("c:\\temp\\evil.exe")).toBe("evil.exe");
    expect(safeDiskName("résumé final.pdf")).toBe("r_sum__final.pdf");
    expect(safeDiskName("")).toBe("file");
  });

  it("builds tenant/ticket-scoped keys with a random prefix", () => {
    const a = buildStorageKey("t1", "ticket-1", "report.pdf");
    const b = buildStorageKey("t1", "ticket-1", "report.pdf");
    expect(a).toMatch(/^t1\/ticket-1\/[0-9a-f-]{36}-report\.pdf$/);
    expect(a).not.toBe(b); // random per upload
  });
});

describe("maxAttachmentBytes", () => {
  it("defaults to 10 MB and honours ATTACHMENT_MAX_MB", () => {
    const MB = 1024 * 1024;
    expect(maxAttachmentBytes({})).toBe(10 * MB);
    expect(maxAttachmentBytes({ ATTACHMENT_MAX_MB: "1" })).toBe(1 * MB);
    expect(maxAttachmentBytes({ ATTACHMENT_MAX_MB: "garbage" })).toBe(10 * MB);
    expect(maxAttachmentBytes({ ATTACHMENT_MAX_MB: "-5" })).toBe(10 * MB);
  });
});
