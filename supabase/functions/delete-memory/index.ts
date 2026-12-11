import { ApiError, endpoint } from "../_shared/api.ts";
import { adminClient } from "../_shared/admin.ts";
Deno.serve(endpoint(async ({ item_id }, _db, user) => {
  if (
    typeof item_id !== "string" ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(item_id)
  ) throw new ApiError(400, "Invalid memory");
  const admin = adminClient();
  const { data, error } = await admin.rpc("remove_vault_memory", {
    item_id,
    owner_id: user.id,
  });
  if (error) throw error;
  if (!data) throw new ApiError(404, "Memory unavailable");
  if (data.path) {
    // Row deletion is committed. The durable queue retries either failed step.
    try {
      const removed = await admin.storage.from(data.bucket).remove([data.path]);
      if (!removed.error) {
        await admin.rpc("finish_guest_cleanup", {
          batch_id: data.batch,
          bucket_id: data.bucket,
        });
      }
    } catch { /* The cleanup worker reclaims expired leases. */ }
  }
  return { deleted: true };
}));
