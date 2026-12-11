import test from "node:test";
import assert from "node:assert/strict";
import { maintenanceGate } from "../supabase/functions/_shared/maintenance.ts";
import { ownsCaptureKey } from "../supabase/functions/_shared/capture.ts";
import { ingressHash } from "../supabase/functions/_shared/ingress.ts";
import { cleanEntryUrl } from "../src/lib/routing.ts";

test("maintenance configuration fails closed before reading credentials", async () => {
  const unreadable = {
    get headers() {
      throw Error("Headers accessed");
    },
  };
  for (const secret of [undefined, "", "  "])
    assert.equal((await maintenanceGate(unreadable, secret)).status, 503);
  const request = (value) =>
    new Request("http://local", {
      headers: value ? { "x-maintenance-token": value } : {},
    });
  for (const supplied of ["", "incorrect"])
    assert.equal(
      (await maintenanceGate(request(supplied), "expected")).status,
      401,
    );
  assert.equal(await maintenanceGate(request("expected"), "expected"), null);
});

test("settled callbacks and legacy board links preserve history state, other parameters and anchors", () => {
  const state = { existing: true };
  let replacements = 0;
  let location;
  globalThis.window = {
    get location() {
      return location;
    },
    history: {
      state,
      replaceState(s, _, url) {
        assert.equal(s, state);
        replacements++;
        location = new URL(url);
      },
    },
  };
  try {
    for (const [entry, expected] of [
      ["/?tag=a&board=mine#", "/?tag=a"],
      ["/?board=live&tag=a#saved", "/?tag=a#saved"],
      ["/?board=live#access_token=placeholder&refresh_token=placeholder", "/"],
      ["/?board=mine#error=access_denied&error_description=Cancelled", "/"],
      ["/?code=pkce&tag=a", "/?tag=a"],
      ["/?token_hash=temp&type=recovery&tag=a", "/?tag=a"],
      ["/?error=access_denied&error_code=cancelled", "/"],
      ["/?tag=b#section", "/?tag=b#section"],
    ]) {
      location = new URL(entry, "https://example.test");
      cleanEntryUrl();
      assert.equal(location.href, new URL(expected, location.origin).href);
      const count = replacements;
      cleanEntryUrl();
      assert.equal(
        replacements,
        count,
        "refresh must leave the clean URL intact",
      );
    }
  } finally {
    delete globalThis.window;
  }
});

test("capture keys bind a single legacy or current filename to the row owner", () => {
  const uid = crypto.randomUUID(),
    key = crypto.randomUUID();
  for (const suffix of ["", ".png"])
    assert.ok(ownsCaptureKey(uid, uid + "/" + key + suffix));
  for (const path of [
    crypto.randomUUID() + "/" + key,
    uid + "/../" + key,
    uid + "/%2e%2e/" + key,
    uid + "/" + key + ".html",
    null,
  ])
    assert.equal(ownsCaptureKey(uid, path), false);
});

test("IP counters use a salted trusted address or the shared unknown bucket", async () => {
  const headers = new Headers({
    "cf-connecting-ip": "192.0.2.2",
    "x-forwarded-for": "192.0.2.9, 192.0.2.2",
  });
  const hash = await ingressHash(headers, "test salt", "cf-connecting-ip");
  assert.match(hash, /^[\da-f]{64}$/);
  assert.equal(
    hash,
    await ingressHash(headers, "test salt", "x-forwarded-for"),
  );
  assert.notEqual(
    hash,
    await ingressHash(headers, "another salt", "cf-connecting-ip"),
  );
  assert.equal(
    await ingressHash(headers, "test salt"),
    await ingressHash(new Headers(), "test salt"),
  );
});
