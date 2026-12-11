import { ApiError, endpoint } from "../_shared/api.ts";
import { generateEmbedding } from "../_shared/embedding.ts";
import { interpret } from "./intent.ts";
Deno.serve(
  endpoint(async (body, db) => {
    const start = performance.now();
    const query =
      typeof body.query === "string" ? body.query.normalize("NFKC").trim() : "";
    const {
      only_public = false,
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
          !["note", "url", "image", "document"].includes(item_type))) ||
      ![semantic_weight, full_text_weight].every(
        (n) => typeof n === "number" && n >= 0 && n <= 1,
      ) ||
      !(semantic_weight || full_text_weight)
    )
      throw new ApiError(400, "Invalid search parameters");
    if (only_public) return { results: [], latency_ms: 0, interpreted_query: null };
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
    // Fetch explanatory text only for returned context hits, under the same caller JWT.
    const results = data as {
      id: string;
      match_reason: string;
      context_hint?: string;
    }[];
    const contextHits = results.filter(
      (row) => row.match_reason === "Related context",
    );
    if (contextHits.length) {
      const { data: hints } = await db
        .from("items")
        .select("id,search_context")
        .in(
          "id",
          contextHits.map((row) => row.id),
        );
      const byId = new Map(
        (hints ?? []).map((row) => [row.id, row.search_context]),
      );
      for (const row of contextHits)
        row.context_hint = byId.get(row.id) || undefined;
    }
    return {
      latency_ms: Math.round(performance.now() - start),
      results,
      interpreted_query: interpreted !== query ? interpreted : null,
    };
  }),
);
