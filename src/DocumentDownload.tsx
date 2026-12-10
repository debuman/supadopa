import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import type { Item } from "./lib/items";
import { supabase } from "./lib/supabase";

export function DocumentDownload({ item }: { item: Item }) {
  const [meta, setMeta] = useState<{
    user_id: string;
    document_name: string;
    index_note: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void supabase
      ?.from("items")
      .select("user_id,document_name,index_note")
      .eq("id", item.id)
      .single()
      .then(({ data, error }) => {
        if (active) {
          setMeta(data);
          if (error) setError("Document details are unavailable.");
        }
      });
    return () => {
      active = false;
    };
  }, [item.id, item.status]);
  async function download() {
    if (!meta || !supabase) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.storage
        .from("documents")
        .download(meta.user_id + "/" + item.id);
      if (error) throw error;
      const url = URL.createObjectURL(data),
        a = document.createElement("a");
      a.href = url;
      a.download = meta.document_name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      setError("Download failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button
        className="header-btn"
        disabled={busy || !meta}
        onClick={download}
      >
        <Download size={14} />
        {busy ? "Downloading…" : "Download original"}
      </button>
      {(meta?.index_note || item.index_note) && (
        <p>{meta?.index_note || item.index_note}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
