import { useCallback, useEffect, useState } from "react";
import { validateFile } from "./attachments";
import { columns, type Item } from "./items";
import { supabase, ensureSession } from "./supabase";

export function useVault(
  user: string,
  query: string,
  weight: number,
  type: string,
) {
  const [error, setError] = useState("");
  const [version, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [snapshot, store] = useState<{
    key: string;
    items: Item[];
    interpreted: string | null;
  } | null>(null);
  const [pending, setPending] = useState<(Item & { owner: string })[]>([]);
  const [flash, setFlash] = useState("");
  const key = JSON.stringify([
    user,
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
    const db = supabase!;
    const channel = db
      .channel("vault:" + user, { config: { private: true } })
      .on("broadcast", { event: "changed" }, ({ payload }) => {
        if (payload.status === "ready" && payload.operation !== "DELETE")
          setFlash(payload.id);
        refresh((n) => n + 1);
      })
      .subscribe((state) => {
        if (state === "SUBSCRIBED") refresh((n) => n + 1);
      });
    return () => {
      void db.removeChannel(channel);
    };
  }, [user]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const timer = setTimeout(
      async () => {
        setBusy(true);
        try {
          const db = supabase!;
          let interpreted: string | null = null;
          let items: Item[];
          if (query.trim()) {
            const { data, error } = await db.functions.invoke("search-items", {
              signal: controller.signal,
              body: {
                query: query.trim(),
                item_type: type || null,
                only_public: false,
                semantic_weight: weight / 100,
                full_text_weight: 1 - weight / 100,
              },
            });
            if (error) throw error;
            items = data.results;
            interpreted = data.interpreted_query ?? null;
          } else {
            let request = db
              .from("items")
              .select(columns)
              .eq("is_public", false)
              .eq("user_id", user);
            if (type) request = request.eq("item_type", type);
            const { data, error } = await request
              .order("created_at", { ascending: false })
              .limit(100)
              .abortSignal(controller.signal);
            if (error) throw error;
            items = data as Item[];
          }
          if (active) {
            store({ key, items, interpreted });
            setPending((old) =>
              old.filter((p) => !items.some((i) => i.id === p.id)),
            );
          }
        } catch {
          if (active)
            setError(
              query.trim()
                ? "Search is temporarily unavailable. Please try again."
                : "Couldn’t load your memories. Please refresh to try again.",
            );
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
  }, [key, query, user, weight, type, version, fail]);

  async function index(id: string) {
    try {
      const { data, error } = await supabase!.functions.invoke("ingest-item", {
        body: { item_id: id },
      });
      if (error) {
        if (error.context?.status === 429) {
          const seconds = Number(error.context.headers.get("Retry-After"));
          let when = "in a few minutes";
          if (seconds > 0 && seconds < 60) when = "in a minute";
          else if (seconds >= 60 && seconds < 3600) {
            const minutes = Math.ceil(seconds / 60);
            when = "in " + minutes + (minutes === 1 ? " minute" : " minutes");
          } else if (seconds >= 3600 && seconds <= 86400) {
            const time = new Intl.DateTimeFormat("en", {
              weekday: "short",
              hour: "numeric",
              minute: "2-digit",
            });
            when = "after " + time.format(Date.now() + seconds * 1000);
          }
          throw new Error(
            "Your memory is saved. Open it and retry the search update " +
              when +
              ".",
          );
        }
        throw new Error(
          "Your memory was saved. Open it to try preparing it for search again.",
        );
      }
      if (data?.status === "ready") setFlash(id);
      return data?.status === "ready"
        ? "Ready to search."
        : "Your search update is in progress.";
    } catch (e) {
      const message =
        e instanceof Error
          ? e.message
          : "Couldn’t prepare this memory for search.";
      setError(message);
      return message;
    } finally {
      refresh((n) => n + 1);
    }
  }
  async function capture(content: string, file?: File | null) {
    const db = supabase!;
    const s = await ensureSession();
    if (!s || s.user.id !== user)
      throw new Error("Please sign in again to save this memory.");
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
      if (error) throw new Error("Couldn’t upload the file. Please try again.");
    }
    const match = !file && content.match(/^(https?:\/\/[^\s]+)/i);
    const record = {
      id,
      user_id: s.user.id,
      is_public: false,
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
      throw new Error("Couldn’t save this memory. Please try again.");
    }
    setPending((old) => [{ ...(data as Item), owner: s.user.id }, ...old]);
    refresh((n) => n + 1);
    void index(data.id);
  }
  const current = snapshot?.key === key ? snapshot : null;
  const items = current?.items ?? [];
  return {
    reload: () => refresh((n) => n + 1),
    items: [
      ...pending.filter(
        (p) =>
          (!type || p.item_type === type) &&
          p.owner === user &&
          !query &&
          !items.some((i) => p.id === i.id),
      ),
      ...items,
    ],
    interpreted: current?.interpreted ?? null,
    error,
    setError,
    fail,
    busy: busy || (!current && !error),
    capture,
    index,
    flash,
  };
}
