import catalog from "../data/catalog.json";
import { supabase } from "./supabase";

export type Item = (typeof catalog)[number] & {
  user_id?: string;
  document_name?: string | null;
  index_note?: string | null;
  semantic_rank?: number | null;
  match_reason?: string;
  context_hint?: string;
  keyword_rank?: number | null;
};
export const examples: Item[] = catalog;
export const columns =
  "id,user_id,document_name,index_note,item_type,title,summary,content,tags,source_url,image_path,is_public,status,created_at";
export function imageUrl(path: string | null) {
  if (!path) return undefined;
  if (path.startsWith("/samples/")) return path;
  return supabase?.storage.from("captures").getPublicUrl(path).data.publicUrl;
}
export function webUrl(raw: string | null) {
  try {
    const u = new URL(raw ?? "");
    return ["https:", "http:"].includes(u.protocol) ? u.href : undefined;
  } catch {
    return undefined;
  }
}
