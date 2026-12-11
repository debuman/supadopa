import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import {
  ArrowRight,
  Box,
  FileText,
  Grid2X2,
  Paperclip,
  Plus,
  Search,
  X,
} from "lucide-react";
import { acceptFiles, attachmentKind, validateFile } from "./lib/attachments";
import { useVault } from "./lib/useVault";
import { supabase } from "./lib/supabase";
import { Brand } from "./Landing";
import { Detail } from "./Detail";
import { Card } from "./Card";
import type { Item } from "./lib/items";
const filters = ["All memories", "Links", "Notes", "Images", "Documents"];
const types = ["", "url", "note", "image", "document"];
export default function Vault({ user }: { user: User }) {
  const [query, setQuery] = useState(""),
    [weight, setWeight] = useState(50),
    [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false),
    [filter, setFilter] = useState(0),
    [detail, setDetail] = useState<Item | null>(null);
  const vault = useVault(user.id, query, weight, types[filter]);
  const [notice, setNotice] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const report = vault.setError;
  const attach = useCallback(
    (value?: File | null) => {
      if (!value) return;
      try {
        validateFile(value);
      } catch (err) {
        setFile(null);
        report((err as Error).message);
        return;
      }
      report("");
      setFile(value);
    },
    [report],
  );
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      const value = e.clipboardData?.files[0];
      if (value) {
        e.preventDefault();
        attach(value);
      }
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [attach]);
  async function capture() {
    if ((!draft.trim() && !file) || saving) return;
    setSaving(true);
    vault.setError("");
    try {
      await vault.capture(draft.trim(), file);
      setFile(null);
      setNotice("Memory saved.");
      setDraft("");
      setQuery("");
      setFilter(0);
    } catch (e) {
      vault.fail(e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <header>
        <div className="top wrap">
          <Brand />
          <details className="account-menu trailing">
            <summary aria-label="Account menu">
              {(typeof user.user_metadata?.full_name === "string" &&
                user.user_metadata.full_name) ||
                user.email ||
                "Account"}
            </summary>
            <div>
              <p>{user.email}</p>
              <button
                className="header-btn"
                onClick={async () => {
                  const { error } = await supabase!.auth.signOut({
                    scope: "local",
                  });
                  if (error)
                    report("We couldn’t sign you out. Please try again.");
                }}
              >
                Sign out
              </button>
            </div>
          </details>
        </div>
      </header>
      <main className="wrap">
        <section className="hero">
          <div>
            <h1>
              Your vault<span>.</span>
            </h1>
            <p>Save something worth keeping. Find it in your own words.</p>
          </div>
        </section>
        <div className="tools">
          <section
            className={"panel capture " + (dragging ? "dragging" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files.length > 1) {
                report("Capture one file at a time.");
                return;
              }
              attach(e.dataTransfer.files[0]);
            }}
          >
            <div className="panel-title">
              <span className="iconbox">
                <Plus />
              </span>
              <h2>Quick capture</h2>
              <kbd>⌘ / Ctrl ↵</kbd>
            </div>
            <input
              ref={picker}
              type="file"
              hidden
              accept={acceptFiles}
              onChange={(e) => {
                attach(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {file && (
              <div className="attachment">
                {file.name}
                <button
                  aria-label="Remove attachment"
                  onClick={() => setFile(null)}
                >
                  <X size={13} />
                </button>
              </div>
            )}
            <div className="entry">
              <textarea
                aria-label="Memory to capture"
                maxLength={12000}
                placeholder="Drop a document, paste an image, or write a note or link…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    void capture();
                  }
                }}
              />
            </div>
            <div className="capture-foot">
              <span className="capture-type">
                <button
                  title="Attach document or image (up to 5 MiB)"
                  aria-label="Attach document or image"
                  onClick={() => picker.current?.click()}
                >
                  <Paperclip size={15} /> Attach file
                </button>
                <FileText size={13} />
                {file
                  ? attachmentKind(file) === "image"
                    ? "IMAGE"
                    : file.name.split(".").pop()?.toUpperCase()
                  : /^https?:\/\//i.test(draft)
                    ? "URL"
                    : "NOTE"}
              </span>
              <button
                className="primary"
                onClick={capture}
                disabled={(!draft.trim() && !file) || saving}
              >
                {saving ? "Saving…" : "Capture"}
                <ArrowRight size={15} />
              </button>
            </div>
          </section>
          <section className="panel search">
            <div className="panel-title">
              <span className="iconbox accent">
                <Search />
              </span>
              <h2>Find a memory</h2>
            </div>
            <label className="searchbox">
              <Search size={16} />
              <input
                aria-label="Search memories"
                placeholder="Search by keyword or ask what you remember…"
                maxLength={1000}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button aria-label="Clear search" onClick={() => setQuery("")}>
                  <X size={14} />
                </button>
              )}
            </label>
            <div className="search-options">
              <label>
                Search mode{" "}
                <select
                  aria-label="Search mode"
                  value={weight}
                  onChange={(e) => setWeight(Number(e.target.value))}
                >
                  <option value={50}>Smart</option>
                  <option value={0}>Keyword</option>
                </select>
              </label>
              <details className="search-tips">
                <summary>Search tips</summary>
                <p>
                  Type a keyword or describe what you remember. Use quotes for a
                  phrase, OR for alternatives, or -word to leave something out.
                </p>
              </details>
            </div>
          </section>
        </div>
        {notice && (
          <p role="status" className="feedback">
            {notice}
          </p>
        )}
        {vault.error && (
          <div className="notice" role="alert">
            {vault.error}
            <button aria-label="Dismiss" onClick={() => vault.setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        <section className="feed">
          <div className="feed-title">
            <div>
              <Grid2X2 size={20} />
              <h2>{query ? "Search results" : "Saved memories"}</h2>
              <b>{vault.items.length}</b>
            </div>
          </div>
          <div className="tabs">
            {filters.map((f, i) => (
              <button
                key={f}
                aria-pressed={i === filter}
                className={i === filter ? "selected" : ""}
                onClick={() => setFilter(i)}
              >
                {f}
              </button>
            ))}
          </div>
          <div className="cards">
            {vault.items.map((item) => (
              <Card
                key={item.id}
                item={item}
                query={vault.interpreted ?? query}
                flash={vault.flash === item.id}
                open={() => setDetail(item)}
              />
            ))}
          </div>
          {!vault.items.length && (
            <div className="empty">
              <Box />
              <h3>
                {vault.busy
                  ? "Searching the vault…"
                  : query
                    ? "No matching memories"
                    : filter
                      ? "Nothing saved in this category"
                      : "Save your first memory"}
              </h3>
              <p>
                {query
                  ? "Try another query or change the type filter."
                  : filter
                    ? "Choose All memories or add something here."
                    : "Paste a link, write a note, press Ctrl+V (⌘V on Mac) with a screenshot, or drop a PDF into Quick capture."}
              </p>
            </div>
          )}
        </section>
      </main>
      {detail && (
        <Detail
          key={detail.id}
          item={vault.items.find((i) => i.id === detail.id) ?? detail}
          close={() => setDetail(null)}
          saved={(item) => {
            setDetail(null);
            setNotice("Changes saved.");
            vault.reload();
            if (item.status !== "ready") void vault.index(item.id);
          }}
          deleted={() => {
            setDetail(null);
            setNotice("Memory deleted.");
            vault.reload();
          }}
          retry={vault.index}
          open={setDetail}
        />
      )}
    </>
  );
}
