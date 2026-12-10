import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { endpoint, ApiError } from "../_shared/api.ts";

Deno.serve(
  endpoint(async ({ item_id }, db) => {
    if (typeof item_id !== "string" || !/^[a-f\d-]{36}$/i.test(item_id))
      throw new ApiError(400, "Invalid document ID");
    // The caller's JWT and item RLS authorize this exact row before opening Storage.
    const { data: row, error } = await db
      .from("items")
      .select("id,user_id")
      .eq("item_type", "document")
      .eq("id", item_id)
      .maybeSingle();
    if (error) throw error;
    if (!row) throw new ApiError(404, "Document unavailable");
    const storage = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    ).storage;
    const result = await storage
      .from("documents")
      .download(row.user_id + "/" + row.id);
    if (result.error) throw new ApiError(404, "Original unavailable");
    return new Response(result.data, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }),
);
