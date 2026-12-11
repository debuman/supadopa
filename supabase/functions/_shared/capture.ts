const captureName =
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?:\.(?:png|webp|jpe?g))?$/i;

export function ownsCaptureKey(owner: string, key: unknown): key is string {
  if (typeof key !== "string") return false;
  const parts = key.split("/");
  return (
    parts.length === 2 &&
    parts[0] === owner &&
    captureName.test(parts[1]) &&
    !/\s/.test(parts[1])
  );
}

export function imageMime(blob: Blob) {
  const mime = blob.type.split(";")[0].toLowerCase();
  return ["image/jpeg", "image/png", "image/webp"].includes(mime) ? mime : null;
}
