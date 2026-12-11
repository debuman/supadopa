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

export function cleanEntryUrl() {
  cleanAuthFragment();
  const url = new URL(window.location.href);
  if (["mine", "live"].includes(url.searchParams.get("board") ?? ""))
    url.searchParams.delete("board");
  if (url.searchParams.has("token_hash")) {
    url.searchParams.delete("token_hash");
    url.searchParams.delete("type");
  }
  for (const key of ["code", "error", "error_code", "error_description"])
    url.searchParams.delete(key);
  if (url.href !== window.location.href)
    window.history.replaceState(window.history.state, "", url);
}
