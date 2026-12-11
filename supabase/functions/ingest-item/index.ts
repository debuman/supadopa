import { adminClient } from "../_shared/admin.ts";
import { ingressHash } from "../_shared/ingress.ts";
import { imageMime, ownsCaptureKey } from "../_shared/capture.ts";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { ApiError, endpoint } from "../_shared/api.ts";
import {
  contextualize,
  contextVersion,
  embedMemory,
} from "../_shared/search-context.ts";
import { extractDocument } from "./documents.ts";
import { describe, type ImageData, readArticle } from "./extract.ts";

Deno.serve(
  endpoint(async ({ item_id, curated = false }, db, user, request) => {
    if (typeof item_id !== "string" || !/^[a-f0-9-]{36}$/i.test(item_id)) {
      throw new ApiError(400, "Invalid item ID");
    }
    const admin = adminClient();
    const salt = Deno.env.get("INGEST_IP_SALT");
    if (!salt?.trim()) {
      throw new ApiError(503, "Indexing temporarily unavailable");
    }
    const ip_hash = await ingressHash(
      request.headers,
      salt,
      Deno.env.get("INGEST_IP_HEADER"),
    );
    const { data: claim, error: claimError } = await admin.rpc(
      "claim_ingestion",
      {
        item_id,
        owner_id: user.id,
        ip_hash,
      },
    );
    if (claimError) throw claimError;
    const limited = (seconds: number) =>
      new ApiError(
        429,
        "Indexing limit reached. Please retry after " + seconds + " seconds.",
        seconds,
      );
    if (claim.state === "limited") throw limited(claim.retry_after);
    if (claim.state === "missing") {
      throw new ApiError(404, "Memory unavailable");
    }
    if (claim.state === "ready") return { id: item_id, status: "ready" };
    if (claim.state === "busy") return { id: item_id, status: "processing" };
    if (claim.state !== "claimed" || !claim.ticket) {
      throw new ApiError(503, "Could not claim item");
    }
    const reserveVision = async (units: number) => {
      const { data, error } = await admin.rpc("reserve_vision", {
        item_id,
        ticket: claim.ticket,
        ip_hash,
        units,
      });
      if (error) throw error;
      if (data > 0) throw limited(data);
    };
    try {
      const { data: item, error } = await db
        .from("items")
        .select(
          "item_type,content,source_url,image_path,title,summary,tags,document_name,needs_reembedding",
        )
        .eq("id", item_id)
        .eq("user_id", user.id)
        .single();
      if (error) throw error;
      let memory = {
        title: item.title,
        summary: item.summary,
        tags: item.tags ?? [],
        content: item.content,
      };
      let indexNote: string | null = null;
      if (!item.needs_reembedding) {
        let content = (item.content || "").slice(0, 12000),
          image: ImageData | undefined;

        if (item.item_type === "document") {
          const { data: file, error } = await db.storage
            .from("documents")
            .download(user.id + "/" + item_id);
          if (error || !file) {
            throw new ApiError(422, "Could not read the original document.");
          }
          const extracted = await extractDocument(
            file,
            item.document_name,
            reserveVision,
          );
          content = [content, extracted.text].filter(Boolean).join("\n\n");
          indexNote = extracted.note;
        }
        if (!curated && item.item_type === "url") {
          content = [
            content,
            item.source_url,
            await readArticle(item.source_url),
          ]
            .filter(Boolean)
            .join("\n");
        }
        if (!curated && item.item_type === "image") {
          if (!ownsCaptureKey(user.id, item.image_path)) {
            throw new ApiError(400, "Invalid capture path");
          }
          const { data: blob } = await db.storage
            .from("captures")
            .download(item.image_path);
          const mime = blob && imageMime(blob);
          if (!blob || !mime) throw new ApiError(422, "Could not read capture");
          await reserveVision(1);
          image = { mime, base64: encodeBase64(await blob.arrayBuffer()) };
        }
        let description;
        try {
          description = curated && item.title && item.summary
            ? {
              title: item.title,
              summary: item.summary,
              tags: item.tags,
              ocr: "",
            }
            : await describe(
              image
                ? [item.title, content].filter(Boolean).join("\n")
                : item.item_type === "document"
                ? [
                  item.document_name,
                  content.slice(0, 6000),
                  content.length > 6000 ? content.slice(-1500) : "",
                ].join("\n")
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
        const { summary, tags, ocr } = description;
        const title = item.item_type === "document"
          ? item.document_name
          : description.title;
        if (image) content = [content, ocr].filter(Boolean).join("\n");
        memory = { title, summary, tags, content };
      }
      // A provider outage must not prevent basic capture and text retrieval.
      const search_context = await contextualize(memory).catch(() => null);
      const embedding = await embedMemory(memory, search_context);
      const { data: saved, error: updateError } = await admin
        .from("items")
        .update({
          ...memory,
          needs_reembedding: false,
          embedding,
          index_note: indexNote,
          search_context,
          search_context_version: search_context === null ? 0 : contextVersion,
          status: "ready",
          ingest_claim: null,
          ingest_until: null,
        })
        .eq("id", item_id)
        .eq("user_id", user.id)
        .eq("ingest_claim", claim.ticket)
        .select("id")
        .maybeSingle();
      if (!updateError && !saved) {
        throw new ApiError(409, "Indexing claim expired");
      }
      if (updateError) throw updateError;
      return { id: item_id, status: "ready" };
    } catch (err) {
      await admin
        .from("items")
        .update({
          status: "failed",
          ingest_claim: null,
          ingest_until: null,
          index_note: err instanceof ApiError
            ? err.message
            : "Indexing failed. Please retry.",
        })
        .eq("id", item_id)
        .eq("user_id", user.id)
        .eq("ingest_claim", claim.ticket);
      throw err;
    }
  }),
);
