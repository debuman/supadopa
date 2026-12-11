import { maintenanceGate } from "../_shared/maintenance.ts";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import {
  contextualize,
  contextVersion,
  embedMemory,
} from "../_shared/search-context.ts";

// Maintenance-only. No caller-selected rows and no memory data in responses.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS")
    return new Response(null, {
      status: 204,
      headers: { "Access-Control-Allow-Methods": "POST, OPTIONS" },
    });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const denied = await maintenanceGate(
    req,
    Deno.env.get("CONTEXT_BACKFILL_TOKEN"),
  );
  if (denied) return denied;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) return new Response(null, { status: 503 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, {
    auth: { persistSession: false },
  });
  const { data, error } = await db
    .from("items")
    .select("id,title,summary,tags,content")
    .eq("status", "ready")
    .lt("search_context_version", contextVersion)
    .order("id")
    .limit(4);
  if (error)
    return Response.json(
      { error: "Could not read pending batch" },
      { status: 502 },
    );
  const batch = await Promise.allSettled(
    data.map(async (memory) => {
      const context = await contextualize(memory);
      const patch = context
        ? {
            search_context: context,
            embedding: await embedMemory(memory, context),
          }
        : { search_context: "" };
      const { error } = await db
        .from("items")
        .update({ ...patch, search_context_version: contextVersion })
        .eq("id", memory.id)
        .eq("status", "ready")
        .lt("search_context_version", contextVersion);
      if (error) throw error;
    }),
  );
  const failed = batch.filter((r) => r.status === "rejected").length;
  return Response.json({
    processed: data.length - failed,
    failed,
    empty: data.length === 0,
  });
});
