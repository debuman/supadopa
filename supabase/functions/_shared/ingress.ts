import { isIP } from "node:net";

// Enable a header only where the last trusted proxy overwrites it. Without
// that contract all traffic shares a conservative, non-spoofable IP bucket.
export async function ingressHash(
  headers: Headers,
  salt: string,
  source?: string,
) {
  if (!salt.trim()) throw new Error("Missing quota salt");
  let ip = "";
  if (source === "cf-connecting-ip") ip = headers.get(source)?.trim() ?? "";
  else if (source === "x-forwarded-for")
    ip = headers.get(source)?.split(",").at(-1)?.trim() ?? "";
  else if (source) throw new Error("Invalid trusted ingress header");
  const family = isIP(ip);
  const address =
    family === 6
      ? new URL("http://[" + ip + "]").hostname
      : family === 4
        ? ip
        : "unknown";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(salt + "\0" + address),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
