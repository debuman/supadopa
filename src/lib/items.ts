export interface Item {
  id: string;
  user_id?: string;
  item_type: "note" | "url" | "image" | "document";
  title: string | null;
  summary: string | null;
  tags: string[];
  content: string | null;
  source_url: string | null;
  image_path: string | null;
  is_public: boolean;
  status: string;
  created_at: string;
  document_name?: string | null;
  index_note?: string | null;
  keyword_rank?: number | null;
  match_reason?: string;
  context_hint?: string;
}
export const columns =
  "id,user_id,document_name,index_note,item_type,title,summary,content,tags,source_url,image_path,is_public,status,created_at";
export function webUrl(raw: string | null) {
  try {
    const u = new URL(raw ?? "");
    return ["https:", "http:"].includes(u.protocol) ? u.href : undefined;
  } catch {
    return undefined;
  }
}
