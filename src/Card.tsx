import {
  ArrowUpRight,
  FileText,
  Image as ImageIcon,
  Link2,
  Waypoints,
} from "lucide-react";
import { imageUrl, type Item } from "./lib/items";
const typeIcons = { image: ImageIcon, url: Link2, note: FileText };
export function Card({
  item,
  open,
  flash,
}: {
  item: Item;
  open: () => void;
  flash: boolean;
}) {
  const Icon = typeIcons[item.item_type as keyof typeof typeIcons] ?? FileText;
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
        <img
          loading="lazy"
          className="thumbnail"
          src={imageUrl(item.image_path)}
          alt={item.title}
        />
      )}
      <h3>{item.title || "Untitled memory"}</h3>
      <p>{item.summary || item.content}</p>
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
          {item.semantic_rank
            ? "Semantic #" + item.semantic_rank
            : "No semantic rank"}{" "}
          · {item.keyword_rank ? "Keyword #" + item.keyword_rank : "0 kw match"}
        </small>
      )}
    </button>
  );
}
