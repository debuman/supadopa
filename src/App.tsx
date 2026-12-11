import { isLiveBoard, navigateBoard } from "./lib/routing";
import { siteOrigin } from "./lib/site";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  Box,
  ChevronRight,
  Database,
  FileText,
  Globe2,
  Grid2X2,
  Layers3,
  LogIn,
  LockKeyhole,
  Paperclip,
  QrCode,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { acceptFiles, attachmentKind, validateFile } from "./lib/attachments";
import { useVault } from "./lib/useVault";
import { supabase } from "./lib/supabase";
import { Share } from "./Share";
import { Detail } from "./Detail";
import { Card } from "./Card";
import { MemoryField } from "./MemoryField";
import type { Item } from "./lib/items";

const filters = ["All memories", "Links", "Notes", "Images", "Documents"];
const types = ["", "url", "note", "image", "document"];
export default function App() {
  const [share, setShare] = useState(false);
  const [live, setLive] = useState(
    isLiveBoard(new URL(location.href)),
  );
  const [query, setQuery] = useState(""),
    [weight, setWeight] = useState(50),
    [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false),
    [filter, setFilter] = useState(0),
    [detail, setDetail] = useState<Item | null>(null);
  const vault = useVault(live, query, weight, types[filter]);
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
      setDraft("");
      setQuery("");
      setFilter(0);
    } catch (e) {
      vault.fail(e);
    } finally {
      setSaving(false);
    }
  }
  async function github() {
    if (!supabase) {
      vault.setError("Connect Supabase to sign in.");
      return;
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: { redirectTo: siteOrigin + "/?board=mine" },
    });
    if (error) vault.fail(error);
  }
  const applyBoard = useCallback((value: boolean) => {
    setFile(null);
    setDraft("");
    setLive(value);
    setQuery("");
    setFilter(0);
    setDetail(null);
    report("");
  }, [report]);
  useEffect(() => {
    const restore = () => applyBoard(isLiveBoard(new URL(location.href)));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [applyBoard]);
  function switchBoard(value: boolean) {
    navigateBoard(value);
    applyBoard(value);
  }
  return (
    <>
      <header>
        <div className="top wrap">
          <a href="?board=live" className="brand">
            <img src="/favicon.svg" width="33" height="33" alt="" />
            supadopa
          </a>
          <span className="navline" />
          <nav aria-label="Vault">
            <button
              className={live ? "active" : ""}
              onClick={() => switchBoard(true)}
            >
              <Globe2 />
              Live Demo Board
            </button>
            <button
              className={!live ? "active" : ""}
              onClick={() => switchBoard(false)}
            >
              <LockKeyhole />
              My Vault
            </button>
          </nav>
          <div className="account">
            <i className="dot" />
            {supabase
              ? vault.session?.user.is_anonymous === false
                ? "Signed in"
                : vault.session
                  ? "Guest Session"
                  : "Connecting…"
              : "Sample session"}
          </div>
          {vault.session?.user.is_anonymous !== false && (
            <button className="header-btn auth-btn" onClick={github}>
              <LogIn />
              Sign in with GitHub
            </button>
          )}
          <button className="header-btn" onClick={() => setShare(true)}>
            <QrCode />
            Share QR
          </button>
        </div>
      </header>
      <main className="wrap">
        <div className="crumb">
          <Layers3 size={13} />
          Workspace <ChevronRight size={12} />{" "}
          <strong>{live ? "Live Demo Board" : "My Vault"}</strong>
        </div>
        <section className="hero">
          <div>
            <div className="eyebrow">
              <span className="signal" />{" "}
              {live ? "PUBLIC WORKSPACE" : "PRIVATE WORKSPACE"}
            </div>
            <h1>
              Memory vault<span>.</span>
            </h1>
            <p>
              Capture documents, links, notes, and screenshots. Find them by
              vague memory.
            </p>
          </div>
          <div className="field-panel">
            <MemoryField />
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
                {!live &&
                  attachmentKind(file) === "image" &&
                  " · Anyone with the image URL can view it."}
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
              <h2>Hybrid search</h2>
              <span className="engine">
                {weight === 0
                  ? "FTS"
                  : weight === 100
                    ? "pgvector"
                    : "Hybrid · RRF"}
              </span>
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
            <div className="queries">
              {[
                ["Postgres routing", "how traffic gets routed to postgres"],
                ["HNSW", "HNSW"],
                ["JWT vs API key", "JWT vs API key security"],
              ].map(([label, q]) => (
                <button key={q} onClick={() => setQuery(q)}>
                  <Sparkles size={10} />
                  {label}
                </button>
              ))}
            </div>
            {supabase && (
              <details className="search-tips">
                <summary>Search tips</summary>
                <p>
                  Try a keyword like <code>Postgres</code>, or describe what you
                  remember in a full sentence, like{" "}
                  <code>How does traffic get routed to Postgres?</code>
                </p>
                <p>
                  Use <code>php2 vul</code> for word beginnings,{" "}
                  <code>"connection pool"</code> for a phrase,
                  <code> -draft</code> to exclude a word, or{" "}
                  <code>#architecture</code> for an exact tag. Keyword and
                  hybrid search also check source URLs and common misspellings.
                </p>
              </details>
            )}
            <div className="weight">
              <SlidersHorizontal size={13} />
              <span>Keyword (FTS)</span>
              <input
                type="range"
                aria-label="Semantic search weight"
                title="Keyword (FTS) to Semantic (pgvector)"
                min="0"
                max="100"
                value={weight}
                onChange={(e) => setWeight(+e.target.value)}
                disabled={!supabase}
              />
              <span>Semantic</span>
            </div>
          </section>
        </div>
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
              <h2>{query ? "Search results" : "Memory stream"}</h2>
              <b>{vault.items.length}</b>
            </div>
            <small>
              <Activity size={14} />
              {vault.sample
                ? "Sample board"
                : vault.ms !== null
                  ? vault.ms + "ms · Postgres RPC"
                  : vault.busy
                    ? "Loading…"
                    : "Realtime feed"}
            </small>
          </div>
          {vault.interpreted && (
            <p className="search-interpretation" role="status">
              Searching for <strong>{vault.interpreted}</strong>
            </p>
          )}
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
                    : "No memories here yet"}
              </h3>
              <p>
                {query
                  ? "Try another query or change the type filter."
                  : "Capture a memory to get started."}
              </p>
            </div>
          )}
        </section>
        <footer>
          <span>
            <Zap size={13} />
            Powered by Supabase
          </span>
          <span>
            <Database size={13} />
            pgvector + Postgres FTS
          </span>
        </footer>
      </main>
      {share && <Share close={() => setShare(false)} />}
      {detail && (
        <Detail
          key={detail.id}
          item={vault.items.find((i) => i.id === detail.id) ?? detail}
          close={() => setDetail(null)}
          retry={
            detail.user_id && detail.user_id === vault.session?.user.id
              ? vault.index
              : undefined
          }
          open={setDetail}
        />
      )}
    </>
  );
}
