import test from "node:test";
import assert from "node:assert/strict";
import { maintenanceGate } from "../supabase/functions/_shared/maintenance.ts";
import { ownsCaptureKey } from "../supabase/functions/_shared/capture.ts";
import { ingressHash } from "../supabase/functions/_shared/ingress.ts";
import {
  navigateBoard,
  cleanAuthFragment,
  isLiveBoard,
} from "../src/lib/routing.ts";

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

test("board navigation preserves query, history state and unrelated anchors", () => {
  const entries = [new URL("https://example.test/path?tag=a#section")];
  let offset = 0;
  const state = { from: "demo" };
  globalThis.window = {
    get location() {
      return entries[offset];
    },
    history: {
      state,
      pushState(s, _, url) {
        assert.equal(s, state);
        entries.splice(++offset, Infinity, new URL(url));
      },
      replaceState(s, _, url) {
        assert.equal(s, state);
        entries[offset] = new URL(url);
      },
    },
  };
  try {
    assert.ok(isLiveBoard(window.location));
    navigateBoard(false);
    navigateBoard(false);
    assert.equal(entries.length, 2);
    assert.equal(window.location.search, "?tag=a&board=mine");
    assert.equal(window.location.hash, "#section");
    navigateBoard(true);
    assert.ok(isLiveBoard(window.location));
    offset--;
    assert.equal(isLiveBoard(window.location), false);
    for (const fragment of [
      "#",
      "#error=access_denied&error_description=Cancelled",
      "#access_token=placeholder&refresh_token=placeholder",
    ]) {
      entries[offset] = new URL(
        "https://example.test/path?board=mine&tag=a" + fragment,
      );
      cleanAuthFragment();
      assert.equal(
        window.location.href,
        "https://example.test/path?board=mine&tag=a",
      );
    }
    entries[offset].hash = "section";
    cleanAuthFragment();
    assert.equal(window.location.hash, "#section");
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
