import { timingSafeEqual } from "node:crypto";

export async function maintenanceGate(
  request: Request,
  secret: string | undefined,
) {
  if (!secret?.trim()) return new Response(null, { status: 503 });
  const provided = request.headers.get("x-maintenance-token");
  if (!provided) return new Response(null, { status: 401 });
  const digest = (value: string) =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [expected, actual] = await Promise.all([
    digest(secret),
    digest(provided),
  ]);
  return timingSafeEqual(new Uint8Array(expected), new Uint8Array(actual))
    ? null
    : new Response(null, { status: 401 });
}
