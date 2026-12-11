import { cleanAuthFragment } from "./routing";
import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { validateFile } from "./attachments";
import { columns, examples, type Item } from "./items";
import { supabase, ensureSession } from "./supabase";

export function useVault(
  live: boolean,
  query: string,
  weight: number,
  type: string,
) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const [version, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [snapshot, store] = useState<{
    key: string;
    items: Item[];
    interpreted: string | null;
    ms: number | null;
  } | null>(null);
  const [pending, setPending] = useState<(Item & { owner: string })[]>([]);
  const [flash, setFlash] = useState("");
  const user = session?.user.id;
  const key = JSON.stringify([
    live,
    live ? "" : user,
    query.trim(),
    query.trim() ? weight : 0,
    type,
  ]);
  const fail = useCallback(
    (e: unknown) =>
      setError(
        e instanceof Error ? e.message : "Request failed. Please try again.",
      ),
    [],
  );
  useEffect(() => {
    if (!supabase) {
      cleanAuthFragment();
      return;
    }
    let active = true;
    const { data } = supabase.auth.onAuthStateChange((_event, s) =>
      setSession(s),
    );
    const initialize = async () => {
      try {
        const { error } = await supabase!.auth.initialize();
        if (active && error) fail(error);
      } catch (error) {
        if (active) fail(error);
      } finally {
        if (active) cleanAuthFragment();
      }
      if (active) await ensureSession();
    };
    void initialize().catch((error) => {
      if (active) fail(error);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [fail]);
  useEffect(() => {
    if (!supabase || (!live && !user)) return;
    const channel = supabase
      .channel("board-" + (live ? "live" : user))
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "items",
          filter: live ? "is_public=eq.true" : "user_id=eq." + user,
        },
        (event) => {
          if ("status" in event.new && event.new.status === "ready")
            setFlash(event.new.id);
          refresh((n) => n + 1);
        },
      )
      .subscribe((s) => {
        if (s === "SUBSCRIBED") refresh((n) => n + 1);
      });
    return () => {
      void supabase!.removeChannel(channel);
    };
  }, [live, user]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    if (!supabase || (!live && !user)) return;
    const timer = setTimeout(
      async () => {
        setBusy(true);
        try {
          const db = supabase!;
          let interpreted: string | null = null;
          let items: Item[],
            ms: number | null = null;
          if (query.trim()) {
            await ensureSession();
            if (!active) return;
            const { data, error } = await db.functions.invoke("search-items", {
              signal: controller.signal,
              body: {
                query: query.trim(),
                item_type: type || null,
                only_public: live,
                semantic_weight: weight / 100,
                full_text_weight: 1 - weight / 100,
              },
            });
            if (error) throw error;
            items = data.results;
            interpreted = data.interpreted_query ?? null;
            ms = data.latency_ms;
          } else {
            let request = db
              .from("items")
              .select(columns)
              .eq("is_public", live);
            if (type) request = request.eq("item_type", type);
            if (!live) request = request.eq("user_id", user!);
            const { data, error } = await request
              .order("created_at", { ascending: false })
              .limit(100)
              .abortSignal(controller.signal);
            if (error) throw error;
            items = data as Item[];
          }
          if (active) {
            store({ key, items, ms, interpreted });
            setPending((old) =>
              old.filter((p) => !items.some((i) => i.id === p.id)),
            );
          }
        } catch (e) {
          if (active) fail(e);
        } finally {
          if (active) setBusy(false);
        }
      },
      query.trim() ? 220 : 0,
    );
    return () => {
      clearTimeout(timer);
      active = false;
      controller.abort();
    };
  }, [key, query, live, user, weight, type, version, fail]);

  async function index(id: string) {
    try {
      const { data, error } = await supabase!.functions.invoke("ingest-item", {
        body: { item_id: id },
      });
      if (error) {
        const wait = error.context?.headers?.get("Retry-After");
        if (error.context?.status === 429 && wait)
          throw new Error(
            "Indexing limit reached. Open this memory and retry in " +
              wait +
              " seconds.",
          );
        const detail = await error.context?.json?.().catch(() => null);
        throw new Error(
          detail?.error || "Indexing failed. Open the memory to retry.",
        );
      }
      if (data?.status === "ready") setFlash(id);
    } catch (e) {
      fail(e);
    } finally {
      refresh((n) => n + 1);
    }
  }
  async function capture(content: string, file?: File | null) {
    const db = supabase;
    if (!db)
      throw new Error(
        "Connect Supabase to capture a memory. You can explore the sample board now.",
      );
    const s = await ensureSession();
    if (!s) throw new Error("A guest session is required.");
    const id = crypto.randomUUID();
    const kind = file ? validateFile(file) : null;
    const bucket = kind === "document" ? "documents" : "captures";
    const path = s.user.id + "/" + id;
    if (file) {
      const mime =
        kind === "image"
          ? file.type
          : /\.pdf$/i.test(file.name)
            ? "application/pdf"
            : "text/plain";
      // Multipart uploads use the Blob MIME type, which browsers infer differently for text formats.
      const payload =
        file.type === mime ? file : file.slice(0, file.size, mime);
      const { error } = await db.storage
        .from(bucket)
        .upload(path, payload, { contentType: mime, cacheControl: "0" });
      if (error) throw error;
    }
    const match = !file && content.match(/^(https?:\/\/[^\s]+)/i);
    const record = {
      id,
      user_id: s.user.id,
      is_public: live,
      content,
      source_url: match ? match[1] : null,
      image_path: kind === "image" ? path : null,
      document_name: kind === "document" ? file!.name : null,
      item_type: kind || (match ? "url" : "note"),
      title:
        kind === "document"
          ? file!.name
          : content.slice(0, 80) || file?.name || "Screenshot",
    };
    const { data, error } = await db
      .from("items")
      .insert(record)
      .select(columns)
      .single();
    if (error) {
      if (file) await db.storage.from(bucket).remove([path]);
      throw error;
    }
    setPending((old) => [{ ...(data as Item), owner: s.user.id }, ...old]);
    refresh((n) => n + 1);
    void index(data.id);
  }
  const sample = !supabase && live;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const sampleItems = examples
    .filter((item) => !type || item.item_type === type)
    .map((item) => {
      const text = [item.title, item.summary, item.content, ...item.tags]
        .join(" ")
        .toLowerCase();
      return { item, score: terms.filter((t) => text.includes(t)).length };
    })
    .filter((x) => !terms.length || x.score)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
  const current = snapshot?.key === key ? snapshot : null;
  const items = sample ? sampleItems : (current?.items ?? []);
  return {
    session,
    items: [
      ...pending.filter(
        (p) =>
          (!type || p.item_type === type) &&
          p.owner === user &&
          p.is_public === live &&
          !query &&
          !items.some((i) => p.id === i.id),
      ),
      ...items,
    ],
    ms: current?.ms ?? null,
    interpreted: current?.interpreted ?? null,
    error,
    setError,
    fail,
    busy,
    capture,
    index,
    flash,
    sample,
  };
}
