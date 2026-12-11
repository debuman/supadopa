import { useEffect, useRef, useState } from "react";
import { ensureSession, supabase } from "./lib/supabase";

export function CaptureImage({
  id,
  path,
  title,
  thumbnail,
}: {
  id: string;
  path: string;
  title: string;
  thumbnail?: boolean;
}) {
  const element = useRef<HTMLImageElement>(null);
  const sample = !supabase && path.startsWith("/samples/");
  const [loaded, setLoaded] = useState<{
    id: string;
    path: string;
    url: string;
  } | null>(null);
  useEffect(() => {
    if (sample) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    async function load() {
      const session = await ensureSession();
      if (!session || controller.signal.aborted) return;
      const res = await fetch(
        import.meta.env.VITE_SUPABASE_URL + "/functions/v1/read-capture",
        {
          method: "POST",
          signal: controller.signal,
          cache: "no-store",
          headers: {
            Authorization: "Bearer " + session.access_token,
            apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ item_id: id }),
        },
      );
      if (!res.ok) throw new Error("Image unavailable");
      const blob = await res.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setLoaded({ id, path, url: objectUrl });
    }
    const start = () =>
      void load().catch(() => {
        if (!controller.signal.aborted) setLoaded(null);
      });
    const observer =
      thumbnail && element.current && "IntersectionObserver" in window
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect();
                start();
              }
            },
            { rootMargin: "400px" },
          )
        : null;
    if (observer && element.current) observer.observe(element.current);
    else start();
    return () => {
      observer?.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id, path, sample, thumbnail]);
  const src = sample
    ? path
    : loaded?.id === id && loaded.path === path
      ? loaded.url
      : undefined;
  return (
    <img
      ref={element}
      className={thumbnail ? "thumbnail" : undefined}
      src={src}
      alt={title}
    />
  );
}
