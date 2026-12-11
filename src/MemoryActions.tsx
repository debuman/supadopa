import { useState, type FormEvent } from "react";
import { supabase } from "./lib/supabase";
import { columns, type Item } from "./lib/items";

interface Props {
  item: Item;
  saved: (item: Item) => void;
  deleted: () => void;
}
export function MemoryActions({ item, saved, deleted }: Props) {
  const [mode, setMode] = useState<"edit" | "delete" | null>(null);
  const [revision, setRevision] = useState(0);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [tags, setTags] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function edit() {
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase!
        .from("items")
        .select(columns + ",edit_version")
        .eq("id", item.id)
        .single<Item & { edit_version: number }>();
      if (error || data.status !== "ready") {
        setError("This memory is still being prepared or is unavailable.");
        return;
      }
      setRevision(data.edit_version);
      setTitle(data.title ?? "");
      setSummary(data.summary ?? "");
      setTags((data.tags || []).join(", "));
      setContent(data.content ?? "");
      setMode("edit");
    } catch {
      setError("Couldn’t open this memory. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError("");
    try {
      const changes = {
        title: title.trim(),
        summary: summary.trim(),
        tags: [
          ...new Set(
            tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ],
        ...(item.item_type === "note" ? { content: content.trim() } : {}),
      };
      const { data, error } = await supabase!
        .from("items")
        .update(changes)
        .eq("id", item.id)
        .eq("status", "ready")
        .eq("edit_version", revision)
        .select(columns)
        .maybeSingle();
      if (error || !data) {
        setError(
          "This memory may have changed. Cancel and reopen the editor to try again.",
        );
        return;
      }
      setMode(null);
      saved(data as Item);
    } catch {
      setError("Couldn’t save your changes. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabase!.functions.invoke("delete-memory", {
        body: { item_id: item.id },
      });
      if (error?.context?.status === 404) {
        const remaining = await supabase!
          .from("items")
          .select("id")
          .eq("id", item.id)
          .maybeSingle();
        if (!remaining.error && !remaining.data) {
          deleted();
          return;
        }
      }
      if (error) {
        setError("Couldn’t delete this memory. Please try again.");
        return;
      }
      deleted();
    } catch {
      setError("Couldn’t delete this memory. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="Manage memory">
      {mode === "edit" ? (
        <form className="account-form" onSubmit={save}>
          <label>
            Title
            <input
              required
              maxLength={250}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label>
            Summary
            <textarea
              rows={2}
              maxLength={4000}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>
          {item.item_type === "note" && (
            <label>
              Note
              <textarea
                rows={5}
                maxLength={60000}
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            </label>
          )}
          <label>
            Tags{" "}
            <input
              maxLength={750}
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="Separate tags with commas"
            />
          </label>
          <div className="action-row">
            <button className="primary" disabled={busy || !title.trim()}>
              Save changes
            </button>
            <button
              type="button"
              className="header-btn"
              disabled={busy}
              onClick={() => setMode(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : mode === "delete" ? (
        <>
          <p>
            Delete this memory
            {item.image_path || item.item_type === "document"
              ? " and its original file"
              : ""}
            ? This is permanent.
          </p>
          <div className="action-row">
            <button
              className="header-btn danger"
              disabled={busy}
              onClick={remove}
            >
              Confirm delete
            </button>
            <button
              className="header-btn"
              disabled={busy}
              onClick={() => setMode(null)}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="action-row">
          <button
            className="header-btn"
            disabled={busy || item.status !== "ready"}
            onClick={edit}
          >
            Edit memory
          </button>
          <button
            className="header-btn"
            onClick={() => {
              setError("");
              setMode("delete");
            }}
          >
            Delete memory
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
