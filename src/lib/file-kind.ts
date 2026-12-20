/**
 * What kind of file an attachment is, from its stored type or, when that is missing or generic
 * (some phones upload PDFs as "application/octet-stream"), from its file name.
 */
const EXT: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

/** The file's type: the stored one when it is specific, else the one its extension says. */
export function fileMime(mime: string | null | undefined, name: string | null | undefined): string | null {
  const m = (mime ?? "").toLowerCase();
  if (m && m !== "application/octet-stream" && m !== "binary/octet-stream") return m;
  const ext = (name ?? "").toLowerCase().split(".").pop() ?? "";
  return EXT[ext] ?? (m || null);
}

/** Shown in the page: a picture, a PDF, or anything else (opened in a new tab or downloaded). */
export function fileKind(mime: string | null | undefined, name: string | null | undefined): "image" | "pdf" | "other" {
  const m = fileMime(mime, name);
  // SVG can carry scripts: it is downloaded, not shown.
  if (m && m.startsWith("image/") && m !== "image/svg+xml" && m !== "image/heic") return "image";
  if (m === "application/pdf") return "pdf";
  return "other";
}
