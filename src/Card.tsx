import { CaptureImage } from "./CaptureImage";
import {
  ArrowUpRight,
  FileText,
  Image as ImageIcon,
  Link2,
  Waypoints,
} from "lucide-react";
import { type Item } from "./lib/items";
const typeIcons = { image: ImageIcon, url: Link2, note: FileText };
// Only Unicode letters and digits enter the pattern. React renders every
// matched passage as text, including OCR and content from external pages.
function highlight(text: string, pattern: RegExp | undefined) {
  if (!pattern) return text;
  return text
    .split(pattern)
    .map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}
export function Card({
  item,
  query,
  open,
  flash,
}: {
  item: Item;
  query: string;
  open: () => void;
  flash: boolean;
}) {
  const Icon = typeIcons[item.item_type as keyof typeof typeIcons] ?? FileText;
  const terms = query.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [];
  const pattern =
    item.keyword_rank && terms.length
      ? new RegExp(
          "(?<![\\p{L}\\p{N}])(" +
            terms.sort((a, b) => b.length - a.length).join("|") +
            ")",
          "iu",
        )
      : undefined;
  let preview = item.context_hint || item.summary || item.content || "";
  if (item.match_reason === "Source URL" && item.source_url)
    preview = item.source_url;
  if (
    item.match_reason === "Full text" &&
    pattern &&
    !pattern.test(preview) &&
    item.content
  ) {
    const at = item.content.search(pattern);
    if (at >= 0) {
      const start = Math.max(0, at - 36);
      preview = (start ? "…" : "") + item.content.slice(start, at + 140);
      if (at + 140 < item.content.length) preview += "…";
    }
  }
  return (
    <button className={"memory " + (flash ? "flash" : "")} onClick={open}>
      <div className="card-meta">
        <span>
          <Icon size={13} />
          {item.item_type === "url" ? "Link" : item.item_type}
        </span>
        <ArrowUpRight size={16} />
      </div>
      {item.image_path && (
        <CaptureImage
          id={item.id}
          path={item.image_path}
          title={item.title}
          thumbnail
        />
      )}
      <h3>{highlight(item.title || "Untitled memory", pattern)}</h3>
      <p>{highlight(preview, pattern)}</p>
      {item.status !== "ready" && (
        <small className={"state " + item.status}>
          {item.status === "processing"
            ? "Indexing with Edge AI…"
            : "Indexing failed"}
        </small>
      )}
      <div className="tags">
        {item.tags?.map((t) => (
          <span key={t}>#{t}</span>
        ))}
      </div>
      {(item.semantic_rank || item.keyword_rank) && (
        <small className="rank">
          <Waypoints size={12} />
          {item.match_reason && item.match_reason !== "Semantic" && (
            <span>{item.match_reason} · </span>
          )}
          {item.semantic_rank
            ? "Semantic #" + item.semantic_rank
            : "No semantic rank"}{" "}
          · {item.keyword_rank ? "Keyword #" + item.keyword_rank : "0 kw match"}
        </small>
      )}
    </button>
  );
}
