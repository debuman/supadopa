import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { endpoint, ApiError } from "../_shared/api.ts";
import {
  contextualize,
  contextVersion,
  embedMemory,
} from "../_shared/search-context.ts";
import { describe, readArticle, type ImageData } from "./extract.ts";

Deno.serve(
  endpoint(async ({ item_id, curated = false }, db, user) => {
    if (typeof item_id !== "string" || !/^[a-f0-9-]{36}$/i.test(item_id))
      throw new ApiError(400, "Invalid item ID");
    const own = () =>
      db
        .from("items")
        .select(
          "id,status,item_type,content,source_url,image_path,title,summary,tags",
        )
        .eq("id", item_id)
        .eq("user_id", user.id);
    const { data: item, error } = await own().maybeSingle();
    if (error) throw error;
    if (!item) throw new ApiError(404, "Memory unavailable");
    if (item.status === "ready") return { id: item_id, status: "ready" };
    try {
      let content = (item.content || "").slice(0, 12000),
        image: ImageData | undefined;
      if (!curated && item.item_type === "url")
        content = [content, item.source_url, await readArticle(item.source_url)]
          .filter(Boolean)
          .join("\n");
      if (!curated && item.item_type === "image") {
        if (!item.image_path?.startsWith(user.id + "/"))
          throw new ApiError(400, "Invalid capture path");
        const { data: imageUrl } = db.storage
          .from("captures")
          .getPublicUrl(item.image_path);
        const res = await fetch(imageUrl.publicUrl, {
          signal: AbortSignal.timeout(8000),
        });
        const mime = res.headers.get("content-type")?.split(";")[0] || "";
        if (
          !res.ok ||
          !["image/jpeg", "image/png", "image/webp"].includes(mime)
        )
          throw new ApiError(
            422,
            "Could not read capture (storage HTTP " + res.status + ").",
          );
        image = { mime, base64: encodeBase64(await res.arrayBuffer()) };
      }
      let description;
      try {
        description =
          curated && item.title && item.summary
            ? {
                title: item.title,
                summary: item.summary,
                tags: item.tags,
                ocr: "",
              }
            : await describe(
                image
                  ? [item.title, content].filter(Boolean).join("\n")
                  : content,
                image,
              );
      } catch (err) {
        if (image) throw err;
        description = {
          title: content.split("\n")[0].slice(0, 90) || "Untitled memory",
          summary: content.slice(0, 240),
          tags: [item.item_type],
          ocr: "",
        };
      }
      const { title, summary, tags, ocr } = description;
      if (image) content = [content, ocr].filter(Boolean).join("\n");
      const memory = { title, summary, tags, content };
      // A provider outage must not prevent basic capture and text retrieval.
      const search_context = await contextualize(memory).catch(() => null);
      const embedding = await embedMemory(memory, search_context);
      const { error: updateError } = await db
        .from("items")
        .update({
          title,
          summary,
          tags,
          tags_text: tags.join(" "),
          content,
          embedding,
          search_context,
          search_context_version: search_context === null ? 0 : contextVersion,
          status: "ready",
        })
        .eq("id", item_id)
        .eq("user_id", user.id)
        .neq("status", "ready");
      if (updateError) throw updateError;
      return { id: item_id, status: "ready" };
    } catch (err) {
      await db
        .from("items")
        .update({ status: "failed" })
        .eq("id", item_id)
        .eq("user_id", user.id)
        .neq("status", "ready");
      throw err;
    }
  }),
);
