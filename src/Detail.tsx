import { MemoryActions } from "./MemoryActions";
import { CaptureImage } from "./CaptureImage";
import { useEffect, useState } from "react";
import { ArrowUpRight, Waypoints } from "lucide-react";
import { supabase } from "./lib/supabase";
import { columns, webUrl, type Item } from "./lib/items";
import { DocumentDownload } from "./DocumentDownload";
import { Modal } from "./Modal";
type Related = { id: string; title: string; similarity: number };
export function Detail({
  item,
  close,
  open,
  retry,
  saved,
  deleted,
}: {
  item: Item;
  saved: (item: Item) => void;
  deleted: () => void;
  retry?: (id: string) => Promise<string>;
  close: () => void;
  open: (i: Item) => void;
}) {
  const [retryNote, setRetryNote] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [links, setLinks] = useState<Related[]>([]),
    [status, setStatus] = useState(
      supabase ? "Finding connections…" : "Connections are unavailable.",
    );
  useEffect(() => {
    let active = true;
    if (!supabase) return;
    void supabase
      .rpc("find_related_items", { target_item_id: item.id, match_count: 2 })
      .then(({ data, error }) => {
        if (active) {
          setLinks(data ?? []);
          setStatus(
            error
              ? "Could not load connections."
              : "No close matches in this vault yet.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [item.id, item.status]);
  async function follow(id: string) {
    const { data, error } = await supabase!
      .from("items")
      .select(columns)
      .eq("id", id)
      .single();
    if (error) {
      setStatus("This memory is unavailable.");
      return;
    }
    open(data as Item);
  }
  const url = webUrl(item.source_url);
  return (
    <Modal label={item.title || "Memory"} close={close}>
      <div className="eyebrow">{item.item_type}</div>
      <h2>{item.title}</h2>
      <MemoryActions item={item} saved={saved} deleted={deleted} />
      {retry && item.status !== "ready" && (
        <button
          className="header-btn"
          disabled={retrying}
          onClick={async () => {
            setRetrying(true);
            try {
              setRetryNote(await retry(item.id));
            } finally {
              setRetrying(false);
            }
          }}
        >
          {retrying ? "Preparing…" : "Retry search update"}
        </button>
      )}
      {retryNote && <p role="status">{retryNote}</p>}
      {item.item_type === "document" && <DocumentDownload item={item} />}
      <p>{item.summary}</p>
      {item.image_path && (
        <CaptureImage
          id={item.id}
          path={item.image_path}
          title={item.title ?? "Screenshot"}
        />
      )}
      <p>{item.content}</p>
      {url && (
        <a href={url} rel="noopener noreferrer" target="_blank">
          Open source <ArrowUpRight size={14} />
        </a>
      )}
      <div className="tags">
        {item.tags?.map((t) => (
          <span key={t}>#{t}</span>
        ))}
      </div>
      <h3>
        <Waypoints size={16} /> Related memories
      </h3>
      {links.length ? (
        links.map((link) => (
          <button
            className="related"
            key={link.id}
            onClick={() => follow(link.id)}
          >
            {link.title}
          </button>
        ))
      ) : (
        <small>{status}</small>
      )}
    </Modal>
  );
}
