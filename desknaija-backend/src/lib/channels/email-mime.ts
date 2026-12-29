/**
 * Dependency-free email parsing helpers shared by the Gmail/Zoho REST
 * adapters and the IMAP client.
 *
 * Everything here is pure (no network, no DB): header unfolding, RFC 2047
 * encoded-word decoding, quoted-printable/base64 transfer decoding and a
 * small recursive MIME walker that extracts the text/plain + text/html bodies.
 */
import { htmlToText, normalizeMessageId } from "./graph";

export type RawMailHeader = { name: string; value: string };

export type ParsedMailbox = { name: string | null; address: string };

export type ParsedRawMail = {
  headers: RawMailHeader[];
  subject: string;
  from: ParsedMailbox | null;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  date: Date | null;
  text: string;
  html: string;
};

const WINDOWS_1252: Record<number, number> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};

/** Decode raw bytes using the charset named in a MIME header. */
export function decodeCharset(bytes: Buffer, charset: string | null | undefined): string {
  const normalized = (charset ?? "utf-8").trim().toLowerCase().replace(/["']/g, "");
  if (
    normalized === "utf-8" ||
    normalized === "utf8" ||
    normalized === "us-ascii" ||
    normalized === "ascii"
  ) {
    return bytes.toString("utf8");
  }
  if (
    normalized === "iso-8859-1" ||
    normalized === "iso8859-1" ||
    normalized === "latin1" ||
    normalized === "latin-1"
  ) {
    return bytes.toString("latin1");
  }
  if (normalized === "windows-1252" || normalized === "cp1252") {
    let out = "";
    for (const byte of bytes) {
      const mapped = WINDOWS_1252[byte];
      out += String.fromCharCode(mapped ?? byte);
    }
    return out;
  }
  if (normalized === "utf-16" || normalized === "utf-16le" || normalized === "utf16") {
    return bytes.toString("utf16le");
  }
  try {
    return new TextDecoder(normalized, { fatal: false }).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

/** Decode RFC 2047 encoded-words such as `=?UTF-8?B?...?=`. */
export function decodeEncodedWords(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(
    /=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g,
    (match, charset: string, encoding: string, text: string) => {
      try {
        const bytes =
          encoding.toLowerCase() === "b"
            ? Buffer.from(text.replace(/\s+/g, ""), "base64")
            : (() => {
                const decodedQ = text.replace(/_/g, " ");
                const out: number[] = [];
                for (let i = 0; i < decodedQ.length; i += 1) {
                  const ch = decodedQ[i];
                  if (
                    ch === "=" &&
                    /^[0-9a-fA-F]{2}$/.test(decodedQ.slice(i + 1, i + 3))
                  ) {
                    out.push(
                      Number.parseInt(decodedQ.slice(i + 1, i + 3), 16),
                    );
                    i += 2;
                  } else {
                    out.push(decodedQ.charCodeAt(i) & 0xff);
                  }
                }
                return Buffer.from(out);
              })();
        return decodeCharset(bytes, charset);
      } catch {
        return match;
      }
    },
  );
}

/**
 * Decode a header that may contain several encoded words, including adjacent
 * words split across folding whitespace (joined without the separating space).
 */
export function decodeHeader(value: string | null | undefined): string {
  if (!value) return "";
  let text = value.replace(/\r?\n[ \t]+/g, " ");
  text = text.replace(
    /(\?=\s+)(?==\?[^?\s]+\?[bBqQ]\?)/g,
    "",
  );
  return decodeEncodedWords(text).trim();
}

/** Decode quoted-printable text into a Buffer. */
export function decodeQuotedPrintable(body: string): Buffer {
  const input = body.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "=" && /^[0-9a-fA-F]{2}$/.test(input.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(input.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(input.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export function decodeTransferBody(
  body: Buffer,
  encoding: string | null | undefined,
  charset: string | null | undefined,
): string {
  const normalized = (encoding ?? "7bit").trim().toLowerCase();
  if (normalized === "base64") {
    const text = body.toString("latin1").replace(/\s+/g, "");
    return decodeCharset(Buffer.from(text, "base64"), charset);
  }
  if (normalized === "quoted-printable") {
    return decodeCharset(decodeQuotedPrintable(body.toString("latin1")), charset);
  }
  return decodeCharset(body, charset);
}

/** Split a raw message into its header block and body at the first blank line. */
export function splitHeaderBody(raw: Buffer): {
  headerText: string;
  body: Buffer;
} {
  const crlf = raw.indexOf("\r\n\r\n");
  const lf = raw.indexOf("\n\n");
  let index = -1;
  let sepLength = 0;
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    index = crlf;
    sepLength = 4;
  } else if (lf !== -1) {
    index = lf;
    sepLength = 2;
  }
  if (index === -1) {
    return { headerText: raw.toString("latin1"), body: Buffer.alloc(0) };
  }
  return {
    headerText: raw.subarray(0, index).toString("latin1"),
    body: raw.subarray(index + sepLength),
  };
}

/** Parse an unfolded header block into ordered name/value pairs. */
export function parseHeaderBlock(headerText: string): RawMailHeader[] {
  const unfolded = headerText.replace(/\r?\n[ \t]+/g, " ");
  const headers: RawMailHeader[] = [];
  for (const line of unfolded.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    headers.push({
      name: line.slice(0, colon).trim(),
      value: line.slice(colon + 1).trim(),
    });
  }
  return headers;
}

export function findHeader(
  headers: RawMailHeader[],
  name: string,
): string | null {
  const wanted = name.toLowerCase();
  const found = headers.find((h) => h.name.toLowerCase() === wanted);
  return found?.value ?? null;
}

/** Find every header with this name (used for Received etc.). */
export function findHeaders(
  headers: RawMailHeader[],
  name: string,
): RawMailHeader[] {
  const wanted = name.toLowerCase();
  return headers.filter((h) => h.name.toLowerCase() === wanted);
}

const EMAIL_ADDRESS_RE = /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

/** Parse `"Display Name" <user@example.com>` or a bare address. */
export function parseMailbox(
  raw: string | null | undefined,
): ParsedMailbox | null {
  if (!raw) return null;
  const decoded = decodeHeader(raw);
  const match = decoded.match(EMAIL_ADDRESS_RE);
  if (!match) return null;
  const address = match[0].toLowerCase();
  const angleIndex = decoded.lastIndexOf("<");
  let name: string | null = null;
  if (angleIndex > 0) {
    name =
      decoded
        .slice(0, angleIndex)
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim() || null;
  } else {
    const before = decoded.slice(0, match.index ?? 0).replace(/[()]/g, "").trim();
    name = before.replace(/^["']|["']$/g, "").trim() || null;
  }
  return { name, address };
}

/** Extract `charset` / `boundary` parameters from a structured MIME header. */
export function headerParam(header: string | null, key: string): string | null {
  if (!header) return null;
  const regex = new RegExp(`(?:^|;)\\s*${key}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i");
  const match = header.match(regex);
  return match?.[1] ?? match?.[2] ?? null;
}

type BodyCollector = { text: string[]; html: string[] };

function walkMime(
  headers: RawMailHeader[],
  body: Buffer,
  collector: BodyCollector,
  depth: number,
): void {
  if (depth > 8) return;
  const contentType = findHeader(headers, "content-type") ?? "text/plain; charset=utf-8";
  const mime = contentType.split(";")[0]?.trim().toLowerCase() || "text/plain";
  const disposition = findHeader(headers, "content-disposition") ?? "";
  if (/^\s*attachment/i.test(disposition)) return;

  if (mime.startsWith("multipart/")) {
    const boundary = headerParam(contentType, "boundary");
    if (!boundary) return;
    const raw = body.toString("latin1");
    const delimiter = `--${boundary}`;
    const segments = raw.split(delimiter);
    for (const segment of segments.slice(1)) {
      if (segment.startsWith("--")) break;
      const cleaned = segment.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      const partBuffer = Buffer.from(cleaned, "latin1");
      const { headerText, body: partBody } = splitHeaderBody(partBuffer);
      const partHeaders = parseHeaderBlock(headerText);
      walkMime(partHeaders, partBody, collector, depth + 1);
    }
    return;
  }

  if (mime !== "text/plain" && mime !== "text/html") return;
  const charset = headerParam(contentType, "charset") ?? findHeader(headers, "content-charset");
  const encoding = findHeader(headers, "content-transfer-encoding");
  const text = decodeTransferBody(body, encoding, charset);
  if (!text.trim()) return;
  if (mime === "text/html") collector.html.push(text);
  else collector.text.push(text);
}

/** Parse a raw RFC 5322/MIME message into the fields the ticket pipeline needs. */
export function parseRawMail(raw: Buffer): ParsedRawMail {
  const { headerText, body } = splitHeaderBody(raw);
  const headers = parseHeaderBlock(headerText);
  const subjectHeader = findHeader(headers, "subject");
  const fromHeader = findHeader(headers, "from");
  const messageIdHeader = findHeader(headers, "message-id");
  const inReplyToHeader = findHeader(headers, "in-reply-to");
  const referencesHeader = findHeader(headers, "references");
  const dateHeader = findHeader(headers, "date");

  const collector: BodyCollector = { text: [], html: [] };
  walkMime(headers, body, collector, 0);
  let text = collector.text.join("\n\n").trim();
  const html = collector.html.join("\n").trim();
  if (!text && html) text = htmlToText(html);

  let date: Date | null = null;
  if (dateHeader) {
    const parsed = new Date(dateHeader);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }

  const references = (referencesHeader ?? "")
    .replace(/\r?\n/g, " ")
    .split(/\s+/)
    .map((id) => normalizeMessageId(id))
    .filter((id): id is string => Boolean(id));

  return {
    headers,
    subject: decodeHeader(subjectHeader) || "(no subject)",
    from: parseMailbox(fromHeader),
    messageId: normalizeMessageId(decodeHeader(messageIdHeader)),
    inReplyTo: normalizeMessageId(decodeHeader(inReplyToHeader)),
    references,
    date,
    text,
    html,
  };
}
