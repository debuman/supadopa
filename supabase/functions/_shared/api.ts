import {
  createClient,
  type SupabaseClient,
  type User,
} from "npm:@supabase/supabase-js@2.120.0";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, apikey, x-client-info, content-type",
  "Content-Type": "application/json",
};
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function endpoint(
  handler: (
    data: Record<string, unknown>,
    db: SupabaseClient,
    user: User,
  ) => Promise<unknown>,
) {
  return async (request: Request) => {
    const respond = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers });
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
    if (request.method !== "POST")
      return respond({ error: "POST required" }, 405);
    try {
      const authorization = request.headers.get("authorization") || "";
      if (!authorization.startsWith("Bearer "))
        throw new ApiError(401, "Session required");
      const db = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        {
          global: { headers: { Authorization: authorization } },
          auth: { persistSession: false, autoRefreshToken: false },
        },
      );
      const {
        data: { user },
        error,
      } = await db.auth.getUser(authorization.slice(7));
      if (error || !user) throw new ApiError(401, "Invalid session");
      const data = await request.json().catch(() => null);
      if (!data || typeof data !== "object" || Array.isArray(data))
        throw new ApiError(400, "Expected JSON object");
      const result = await handler(data, db, user);
      if (result instanceof Response) {
        result.headers.set("Access-Control-Allow-Origin", "*");
        return result;
      }
      return respond(result);
    } catch (err) {
      if (err instanceof ApiError)
        return respond({ error: err.message }, err.status);
      console.error(
        "Request failed",
        err instanceof Error ? err.name : "Unknown error",
      );
      return respond({ error: "Request could not be completed" }, 502);
    }
  };
}
