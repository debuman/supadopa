import { ApiError, endpoint } from "../_shared/api.ts";
import { adminClient } from "../_shared/admin.ts";
import { imageMime, ownsCaptureKey } from "../_shared/capture.ts";

Deno.serve(
  endpoint(async ({ item_id }, db) => {
    if (typeof item_id !== "string" || !/^[\da-f-]{36}$/i.test(item_id))
      throw new ApiError(400, "Invalid capture ID");
    const { data: row, error } = await db
      .from("items")
      .select("user_id,image_path")
      .eq("item_type", "image")
      .eq("id", item_id)
      .maybeSingle();
    if (error) throw error;
    if (!row || !ownsCaptureKey(row.user_id, row.image_path))
      throw new ApiError(404, "Capture unavailable");
    const { data: blob } = await adminClient()
      .storage.from("captures")
      .download(row.image_path);
    const mime = blob && imageMime(blob);
    if (!blob || !mime) throw new ApiError(404, "Capture unavailable");
    return new Response(blob, {
      headers: {
        "Content-Type": mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }),
);
