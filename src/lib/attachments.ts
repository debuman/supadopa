const images = ["image/png", "image/jpeg", "image/webp"];
const extensions = ["pdf", "txt", "md", "csv", "tsv", "json", "log"];
export const acceptFiles = [
  ...images,
  ...extensions.map((ext) => "." + ext),
].join(",");
export function attachmentKind(file: File) {
  if (images.includes(file.type)) return "image";
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext && file.name.includes(".") && extensions.includes(ext))
    return "document";
  throw new Error(
    "Choose a PDF, TXT, Markdown, CSV, TSV, JSON, log, or PNG/JPEG/WebP image.",
  );
}
export function validateFile(file: File) {
  const kind = attachmentKind(file);
  if (!file.size || file.size > 5 * 1024 * 1024)
    throw new Error("Choose a nonempty file up to 5 MiB.");
  if (kind === "document" && file.name.length > 255)
    throw new Error("Shorten the filename to 255 characters or fewer.");
  return kind;
}
