import { adminClient } from "../_shared/admin.ts";
import { maintenanceGate } from "../_shared/maintenance.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const denied = await maintenanceGate(
    req,
    Deno.env.get("GUEST_CLEANUP_TOKEN"),
  );
  if (denied) return denied;
  const db = adminClient();
  const { data, error } = await db.rpc("prepare_guest_cleanup");
  if (error) return new Response("Cleanup batch unavailable", { status: 503 });
  let removed = 0;
  for (const bucket of ["captures", "documents"]) {
    const paths = (data.objects as { bucket: string; name: string }[])
      .filter((obj) => obj.bucket === bucket)
      .map((obj) => obj.name);
    if (!paths.length) continue;
    const deletion = await db.storage.from(bucket).remove(paths);
    if (deletion.error)
      return new Response("Storage cleanup will retry", { status: 503 });
    const ack = await db.rpc("finish_guest_cleanup", {
      batch_id: data.batch,
      bucket_id: bucket,
    });
    if (ack.error)
      return new Response("Cleanup acknowledgement will retry", {
        status: 503,
      });
    removed += paths.length;
  }
  return Response.json({ expired: data.expired, removed });
});
