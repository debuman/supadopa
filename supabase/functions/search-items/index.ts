import { ApiError, endpoint } from "../_shared/api.ts";
import { generateEmbedding } from "../_shared/embedding.ts";
import { interpret } from "./intent.ts";
Deno.serve(
  endpoint(async (body, db) => {
    const start = performance.now();
    const query =
      typeof body.query === "string" ? body.query.normalize("NFKC").trim() : "";
    const {
      only_public = true,
      item_type = null,
      semantic_weight = 1,
      full_text_weight = 1,
    } = body;
    if (
      !query ||
      query.length > 1000 ||
      typeof only_public !== "boolean" ||
      (item_type !== null &&
        (typeof item_type !== "string" ||
          !["note", "url", "image"].includes(item_type))) ||
      ![semantic_weight, full_text_weight].every(
        (n) => typeof n === "number" && n >= 0 && n <= 1,
      ) ||
      !(semantic_weight || full_text_weight)
    )
      throw new ApiError(400, "Invalid search parameters");
    const interpreted = await interpret(query);
    const { data, error } = await db.rpc("hybrid_search", {
      query_text: interpreted,
      query_embedding:
        semantic_weight === 0 ? null : await generateEmbedding(interpreted),
      filter_type: item_type,
      semantic_weight,
      full_text_weight,
      only_public,
    });
    if (error) throw error;
    return {
      latency_ms: Math.round(performance.now() - start),
      results: data,
      interpreted_query: interpreted !== query ? interpreted : null,
    };
  }),
);
