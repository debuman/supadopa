import { target } from "../test-target.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch();
try {
  const p = await b.newPage();
  await p.addInitScript(() => {
    window.revokedImages = new Set();
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (value) => {
      window.revokedImages.add(value);
      revoke(value);
    };
  });
  await p.route("https://*.supabase.co/**", (r) =>
    new URL(r.request().url()).hostname === target.hostname
      ? r.continue()
      : r.abort(),
  );
  await p.goto("http://127.0.0.1:5187/?marker=1#");
  const image = p.locator(".thumbnail").first();
  await p.waitForFunction(
    () => document.querySelector(".thumbnail")?.naturalWidth > 0,
    {},
    { timeout: 45000 },
  );
  assert.equal(new URL(p.url()).href.endsWith("#"), false);
  const thumbnailUrl = await image.getAttribute("src");
  await image.click();
  await p.waitForFunction(
    () => document.querySelector("dialog img")?.naturalWidth > 0,
  );
  const fullUrl = await p.locator("dialog img").getAttribute("src");
  await p.keyboard.press("Escape");
  await p.waitForFunction((url) => window.revokedImages.has(url), fullUrl);
  assert.equal(await image.getAttribute("src"), thumbnailUrl);
  await p.getByRole("button", { name: "My Vault", exact: true }).click();
  await p.waitForFunction((url) => window.revokedImages.has(url), thumbnailUrl);
  assert.match(p.url(), /board=mine/);
  await p.reload();
  await p.getByText("No memories here yet").waitFor();
  await p.goBack();
  await image.waitFor();
  await p.goForward();
  await p.getByText("No memories here yet").waitFor();
  assert.match(p.url(), /marker=1/);
  // Replay the SDK's successful implicit callback with this browser's own disposable
  // staging session. Tokens stay inside the test browser and out of test output.
  const sessionId = await p.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      /^sb-.*-auth-token$/.test(k),
    );
    const session = JSON.parse(localStorage.getItem(key));
    const fragment = new URLSearchParams({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: "3600",
      token_type: "bearer",
    });
    localStorage.removeItem(key);
    history.replaceState(
      history.state,
      "",
      "/?board=mine&marker=callback#" + fragment,
    );
    return session.user.id;
  });
  await p.reload();
  await p.waitForFunction((uid) => {
    const key = Object.keys(localStorage).find((k) =>
      /^sb-.*-auth-token$/.test(k),
    );
    return (
      !location.href.includes("#") &&
      key &&
      JSON.parse(localStorage.getItem(key)).user.id === uid
    );
  }, sessionId);
  assert.equal(new URL(p.url()).search, "?board=mine&marker=callback");
  await p.goto(
    "http://127.0.0.1:5187/?board=mine#error=access_denied&error_description=Cancelled",
  );
  await p.reload();
  await p.waitForFunction(() => !location.hash);
  assert.match(
    await p.getByRole("alert").innerText(),
    /Cancelled|access.denied/i,
  );
  console.log(
    "Authenticated card and detail images, default board, refresh, Back/Forward and OAuth error cleanup passed",
  );
} finally {
  await b.close();
}
