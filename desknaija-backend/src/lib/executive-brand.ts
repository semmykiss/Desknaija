export type BrandLogo = {
  buffer: Buffer;
  mime: string;
  dataUrl: string;
  extension: "png" | "jpeg" | "gif" | "webp";
} | null;

const DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAX_LOGO_BYTES = 1_500_000;

function extensionFor(mime: string): "png" | "jpeg" | "gif" | "webp" | null {
  if (mime.includes("png")) return "png";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpeg";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("webp")) return "webp";
  return null;
}

/**
 * Resolve the workspace branding logo to raw bytes for document exporters.
 * Uploaded logos are inline data URLs; remote URLs are fetched with a short
 * timeout and size cap. Anything unavailable is skipped gracefully.
 */
export async function loadBrandLogo(logoUrl: string | null | undefined): Promise<BrandLogo> {
  const url = (logoUrl ?? "").trim();
  if (!url) return null;

  const dataMatch = DATA_URL_RE.exec(url);
  if (dataMatch) {
    const mime = `image/${dataMatch[1]}`;
    const extension = extensionFor(mime);
    if (!extension) return null;
    try {
      const buffer = Buffer.from(dataMatch[2], "base64");
      if (!buffer.length || buffer.length > MAX_LOGO_BYTES) return null;
      return { buffer, mime, dataUrl: url, extension };
    } catch {
      return null;
    }
  }

  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    clearTimeout(timer);
    if (!res.ok) return null;
    const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const extension = extensionFor(contentType);
    if (!extension) return null;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared && declared > MAX_LOGO_BYTES) return null;
    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (!buffer.length || buffer.length > MAX_LOGO_BYTES) return null;
    return {
      buffer,
      mime: contentType,
      dataUrl: `data:${contentType};base64,${buffer.toString("base64")}`,
      extension,
    };
  } catch {
    return null;
  }
}
