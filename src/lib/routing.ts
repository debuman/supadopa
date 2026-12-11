export function isLiveBoard(url: URL) {
  return url.searchParams.get("board") !== "mine";
}

export function navigateBoard(live: boolean) {
  const url = new URL(window.location.href);
  if (isLiveBoard(url) === live) return;
  url.searchParams.set("board", live ? "live" : "mine");
  window.history.pushState(window.history.state, "", url);
}

export function cleanAuthFragment() {
  const url = new URL(window.location.href);
  const params = new URLSearchParams(url.hash.slice(1));
  const authKeys = [
    "access_token",
    "refresh_token",
    "id_token",
    "provider_token",
    "provider_refresh_token",
    "code",
    "error",
    "error_code",
    "error_description",
  ];
  if (
    !(url.hash === "" && url.href.endsWith("#")) &&
    !authKeys.some((key) => params.has(key))
  )
    return;
  url.hash = "";
  window.history.replaceState(window.history.state, "", url);
}
