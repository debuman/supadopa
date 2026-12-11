import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import {
  target,
  admin,
  withLegacyGuest,
  withTestMembers,
} from "../test-target.mjs";

const origin = "http://127.0.0.1:5188";
const sessionKey = "sb-" + target.hostname.split(".")[0] + "-auth-token";
const account = (page) => page.getByLabel("Account menu", { exact: true });
const dialog = (page) => page.getByRole("dialog");
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
const pass = (name) => console.log("PASS", name);

async function openBrowserContext(browser, options = {}) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...options,
  });
  const backend = [];
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === target.origin) {
      backend.push(url.pathname);
      return route.continue();
    }
    if (url.origin === origin || !["http:", "https:"].includes(url.protocol)) {
      return route.continue();
    }
    await route.abort();
    throw new Error(
      "Unexpected external origin in the staging browser: " + url.origin,
    );
  });
  await context.routeWebSocket(
    (url) => url.host !== new URL(origin).host && url.host !== target.host,
    (socket) => socket.close({ code: 1008, reason: "Outside staging" }),
  );
  await context.addInitScript(() => {
    window.revokedImages = new Set();
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => {
      window.revokedImages.add(url);
      revoke(url);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("websocket", (socket) => {
    const url = new URL(socket.url());
    if (url.hostname !== "127.0.0.1") backend.push(url.pathname);
  });
  return { context, page, backend };
}

async function noHorizontalOverflow(page) {
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
    "The mobile page overflows its viewport",
  );
}

async function visitor(browser) {
  const { context, page, backend } = await openBrowserContext(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await page.goto(origin + "/?board=live&campaign=sample#kept");
    const preview = page.getByRole("textbox", {
      name: "Search sample memories",
    });
    await preview.waitFor();
    await page.waitForFunction(
      () => !new URL(location.href).searchParams.has("board"),
    );
    assert.equal(new URL(page.url()).search, "?campaign=sample");
    assert.equal(new URL(page.url()).hash, "#kept");
    await preview.fill("that trip to Japan");
    await page
      .getByRole("heading", { name: "A quiet weekend in Kyoto" })
      .waitFor();
    assert.equal(
      await page
        .getByRole("heading", { name: "Studio lighting handbook" })
        .count(),
      0,
    );
    await preview.fill("unmatchedword");
    await page.getByText(/No sample matches/).waitFor();
    await preview.fill("");
    await button(page, "Privacy").click();
    await dialog(page).waitFor();
    await page.keyboard.press("Escape");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await noHorizontalOverflow(page);
    }
    await page.goto(origin + "/?board=mine&campaign=private#");
    await preview.waitFor();
    await page.waitForFunction(
      () => !location.href.endsWith("#") && !location.search.includes("board="),
    );
    assert.equal(new URL(page.url()).search, "?campaign=private");
    await page.reload();
    await preview.waitFor();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), sessionKey),
      null,
    );
    assert.deepEqual(
      backend,
      [],
      "A signed-out visitor opened a backend connection",
    );
    pass(
      "Mobile landing and local search use zero Supabase HTTP or WebSocket requests; legacy URLs preserve other parameters and anchors",
    );
  } finally {
    await context.close();
  }
}

async function openSignIn(page) {
  await button(page, "Sign in").click();
  await page.getByLabel("Email", { exact: true }).waitFor();
}

async function login(page, member) {
  await openSignIn(page);
  await page.getByLabel("Email", { exact: true }).fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(member.password);
  await button(dialog(page), "Sign in").click();
  await account(page).waitFor();
}

async function logout(page) {
  await account(page).click();
  await button(page, "Sign out").click();
  await button(page, "Get started").waitFor();
  assert.equal(
    await page.locator("dialog[open]").count(),
    0,
    "Sign-out should leave the landing page ready to use",
  );
}

async function legacyGuest(browser) {
  await withLegacyGuest(async ({ session }) => {
    const { context, page, backend } = await openBrowserContext(browser);
    try {
      // Keep the pre-cutover credential available to the API suite. Local browser
      // sign-out still uses the real SDK and must clear the previously saved session.
      await page.route(target.origin + "/auth/v1/logout**", (route) =>
        route.fulfill({
          headers: { "access-control-allow-origin": origin },
          json: {},
        }),
      );
      await context.addInitScript(
        ({ key, saved }) => {
          if (!sessionStorage.getItem("restored")) {
            localStorage.setItem(key, JSON.stringify(saved));
            sessionStorage.setItem("restored", "1");
          }
        },
        { key: sessionKey, saved: session },
      );
      await page.goto(origin);
      await button(page, "Get started").waitFor();
      await page.waitForFunction(
        (key) => !localStorage.getItem(key),
        sessionKey,
      );
      assert.equal(await page.getByRole("alert").count(), 0);
      assert.equal(
        backend.some((path) =>
          /^\/(functions|rest|realtime|storage)\//.test(path),
        ),
        false,
      );
      pass(
        "A restored real anonymous session is cleared before opening any vault connection",
      );
    } finally {
      await context.close();
    }
  });
}

async function privateFixtures(member) {
  const capture = crypto.randomUUID();
  const note = crypto.randomUUID();
  const path = member.id + "/" + capture;
  const png = await readFile(
    new URL("../fixtures/samples/routing.png", import.meta.url),
  );
  const bucket = admin.storage.from("captures");
  assert.ifError(
    (await bucket.upload(path, png, { contentType: "image/png" })).error,
  );
  try {
    const fields = {
      user_id: member.id,
      is_public: false,
      status: "ready",
      content: "Private browser fixture covering database routing.",
      tags: ["routing"],
      embedding: [1, ...Array(383).fill(0)],
    };
    assert.ifError(
      (
        await admin.from("items").insert([
          {
            ...fields,
            id: capture,
            item_type: "image",
            image_path: path,
            title: "Browser fixture screenshot",
          },
          {
            ...fields,
            id: note,
            item_type: "note",
            title: "Browser fixture connection",
          },
        ])
      ).error,
    );
    return { capture, note, path };
  } catch (error) {
    assert.ifError((await bucket.remove([path])).error);
    throw error;
  }
}

async function linkedCallback(email, type, password) {
  // The admin action link uses the staging Auth service without an outbound email.
  const { data, error } = await admin.auth.admin.generateLink({
    type,
    email,
    ...(password ? { password } : {}),
    options: { redirectTo: origin + "/" },
  });
  assert.ifError(error);
  return {
    action: data.properties.action_link,
    tokenHash: data.properties.hashed_token,
    id: data.user.id,
  };
}

async function consumeLink(page, action, marker) {
  assert.equal(new URL(action).origin, target.origin);
  const verification = await fetch(action, { redirect: "manual" });
  assert.ok(
    [302, 303].includes(verification.status),
    "Staging declined the one-time link",
  );
  const fragment = new URL(verification.headers.get("location")).hash;
  assert.ok(
    new URLSearchParams(fragment.slice(1)).has("access_token"),
    "Expected a verified staging session",
  );
  // Never follow the hosted project's fallback site URL or print callback credentials.
  await page
    .goto(origin + "/?board=mine&marker=" + marker + fragment)
    .catch(() => {
      throw new Error("Local navigation for the staging email callback failed");
    });
  await page.waitForFunction(
    () => !location.hash && !location.search.includes("board="),
  );
  assert.equal(new URL(page.url()).searchParams.get("marker"), marker);
}

async function checkEmailFlows(browser, member) {
  const { context, page } = await openBrowserContext(browser);
  const created = new Set();
  const address = () => "supadopa-form-" + crypto.randomUUID() + "@example.com";
  // Set an owned staging mailbox to exercise the external SMTP path as well.
  const mailbox = process.env.TEST_SIGNUP_MAILBOX;
  const publicAddress =
    mailbox?.replace("@", "+supadopa-" + crypto.randomUUID() + "@") ??
    address();
  if (mailbox)
    assert.ok(
      /^[^+@\s]+@[^@\s]+$/.test(mailbox),
      "Use a staging mailbox that supports plus aliases",
    );
  const password = crypto.randomUUID() + "A1!";
  try {
    await page.goto(origin);
    await button(page, "Get started").click();
    await button(dialog(page), "Create account").click();
    await page.getByLabel("Email", { exact: true }).fill(publicAddress);
    await page.getByLabel("Password", { exact: true }).fill(password);
    const signupRequest = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/auth/v1/signup" &&
        r.request().method() === "POST",
    );
    await button(dialog(page), "Create account").click();
    const signup = await signupRequest;
    const reply = await signup.json();
    if (signup.ok()) {
      const id = reply.user?.id ?? reply.id;
      assert.ok(id, "Signup succeeded without a user id");
      created.add(id);
      if (reply.access_token) {
        await account(page).waitFor();
        await logout(page);
      } else {
        await dialog(page)
          .getByRole("status")
          .getByText(/check your email/i)
          .waitFor();
      }
      pass("Real staging self-service signup form accepted by Supabase Auth");
    } else {
      assert.ok(
        !mailbox,
        "Configured staging signup mailbox was rejected by Supabase",
      );
      assert.ok(
        [
          "email_address_invalid",
          "email_address_not_authorized",
          "over_email_send_rate_limit",
          "over_request_rate_limit",
        ].includes(reply.error_code ?? reply.code),
        "Unexpected public signup HTTP " +
          signup.status() +
          " (" +
          (reply.error_code ?? reply.code) +
          ")",
      );
      await dialog(page).getByRole("alert").waitFor();
      console.log(
        "STAGING LIMIT  Public signup email was rejected by Auth (" +
          (reply.error_code ?? reply.code) +
          "); checking real one-time signup and recovery tokens separately",
      );
      await page.route(
        target.origin + "/auth/v1/signup**",
        (route) =>
          route.fulfill({
            headers: { "access-control-allow-origin": origin },
            json: { id: crypto.randomUUID(), identities: [] },
          }),
        { times: 1 },
      );
      await button(dialog(page), "Create account").click();
      await dialog(page)
        .getByRole("status")
        .getByText(/check your email/i)
        .waitFor();
      pass("Signup email confirmation prompt (delivery response simulated)");
    }
    const confirmation = await linkedCallback(address(), "signup", password);
    created.add(confirmation.id);
    await consumeLink(page, confirmation.action, "confirm");
    await account(page).waitFor();
    const confirmed = await admin.auth.admin.getUserById(confirmation.id);
    assert.ifError(confirmed.error);
    assert.ok(confirmed.data.user.email_confirmed_at);
    await logout(page);
    await openSignIn(page);
    await button(dialog(page), "Forgot password?").click();
    await page
      .getByLabel("Email", { exact: true })
      .fill(mailbox ? publicAddress : member.email);
    const recoveryRequest = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/auth/v1/recover" &&
        r.request().method() === "POST",
    );
    await button(dialog(page), "Send reset link").click();
    const recovery = await recoveryRequest;
    if (recovery.ok()) {
      await dialog(page)
        .getByRole("status")
        .getByText(/if an account/i)
        .waitFor();
    } else {
      const result = await recovery.json();
      assert.ok(
        !mailbox,
        "Configured staging recovery mailbox was rejected by Supabase",
      );
      assert.ok(
        [
          "email_address_invalid",
          "email_address_not_authorized",
          "over_email_send_rate_limit",
          "over_request_rate_limit",
        ].includes(result.error_code ?? result.code),
      );
      await dialog(page).getByRole("alert").waitFor();
      console.log(
        "STAGING LIMIT  Reset email delivery was rejected by Auth (" +
          (result.error_code ?? result.code) +
          ")",
      );
      await page.route(
        target.origin + "/auth/v1/recover**",
        (route) =>
          route.fulfill({
            headers: { "access-control-allow-origin": origin },
            json: {},
          }),
        { times: 1 },
      );
      await button(dialog(page), "Send reset link").click();
      await dialog(page)
        .getByRole("status")
        .getByText(/if an account/i)
        .waitFor();
      pass(
        "Non-enumerating recovery email acknowledgement (delivery response simulated)",
      );
    }
    const reset = await linkedCallback(member.email, "recovery");
    assert.equal(reset.id, member.id);
    await consumeLink(page, reset.action, "recover");
    await page.getByLabel("New password", { exact: true }).waitFor();
    assert.equal(await account(page).count(), 0);
    await page.reload();
    await page.getByLabel("New password", { exact: true }).fill(password);
    await button(dialog(page), "Save new password").click();
    await account(page).waitFor();
    await logout(page);
    await login(page, { email: member.email, password });
    pass(
      "One-time signup confirmation, password recovery across reload, new password login and sign-out against real staging Auth",
    );
  } finally {
    await context.close();
    for (const id of created)
      assert.ifError((await admin.auth.admin.deleteUser(id)).error);
  }
}

async function checkCrossDeviceRecovery(browser, member) {
  // An independent browser has no PKCE verifier, session or local signup state.
  const { context, page } = await openBrowserContext(browser);
  try {
    const reset = await linkedCallback(member.email, "recovery");
    assert.ok(
      reset.tokenHash && reset.id === member.id,
      "Missing staging recovery link",
    );
    const callback = new URL("/", origin);
    callback.search = new URLSearchParams({
      token_hash: reset.tokenHash,
      type: "recovery",
      board: "mine",
      marker: "keep",
    }).toString();
    const verified = page.waitForResponse((res) => {
      const url = new URL(res.url());
      return (
        url.origin === target.origin &&
        url.pathname === "/auth/v1/verify" &&
        res.request().method() === "POST"
      );
    });
    await page.goto(callback.href + "#").catch(() => {
      throw new Error("Recovery link navigation failed");
    });
    const response = await verified;
    const body = response.request().postDataJSON();
    assert.ok(
      response.ok() &&
        body.token_hash === reset.tokenHash &&
        body.type === "recovery",
      "Supabase Auth did not accept the one-time recovery token",
    );
    const password = crypto.randomUUID() + "A1!";
    await page.getByLabel("New password", { exact: true }).fill(password);
    await page.waitForFunction(
      () => location.search === "?marker=keep" && !location.href.endsWith("#"),
    );
    assert.equal(await account(page).count(), 0);
    await button(dialog(page), "Save new password").click();
    await account(page).waitFor();
    await logout(page);
    await login(page, { email: member.email, password });
    pass(
      "Fresh browser verifies a real token_hash, cleans the callback URL and signs in with the new password",
    );

    await page.goto(
      origin +
        "/?board=mine&marker=member#error=access_denied&error_description=Cancelled",
    );
    await account(page).waitFor();
    const alert = page
      .getByRole("alert")
      .filter({ hasText: /sign-in link could not be used/i });
    await alert.waitFor();
    await page.waitForFunction(
      () => !location.hash && location.search === "?marker=member",
    );
    assert.ok(
      await page.evaluate(
        ({ key, id }) => JSON.parse(localStorage.getItem(key))?.user?.id === id,
        { key: sessionKey, id: member.id },
      ),
    );
    await button(alert, "Dismiss").click();
    await alert.waitFor({ state: "detached" });
    pass(
      "OAuth failure keeps the signed-in member's vault open and shows a dismissible error",
    );
  } finally {
    await context.close();
  }
}

async function oauth(browser, member) {
  const { context, page } = await openBrowserContext(browser);
  try {
    await page.goto(
      origin +
        "/?board=mine&marker=error#error=access_denied&error_description=Cancelled",
    );
    await page.getByRole("alert").waitFor();
    await page.waitForFunction(
      () => !location.hash && !location.search.includes("board="),
    );
    assert.equal(new URL(page.url()).searchParams.get("marker"), "error");
    for (const provider of ["google", "github"]) {
      await page.goto(origin);
      await openSignIn(page);
      let authorization;
      await page.route(
        target.origin + "/auth/v1/authorize**",
        (route) => {
          authorization = new URL(route.request().url());
          return route.fulfill({
            contentType: "text/plain",
            body: "External provider boundary",
          });
        },
        { times: 1 },
      );
      const label = provider === "google" ? "Google" : "GitHub";
      await button(dialog(page), "Continue with " + label).click();
      await page.waitForURL(target.origin + "/auth/v1/authorize**");
      assert.equal(authorization.searchParams.get("provider"), provider);
      assert.equal(
        authorization.searchParams.get("code_challenge_method")?.toLowerCase(),
        "s256",
      );
      const redirect = new URL(authorization.searchParams.get("redirect_to"));
      assert.equal(redirect.origin, origin);
      if (provider === "github") {
        const challenge = authorization.searchParams.get("code_challenge");
        const code = crypto.randomUUID();
        let exchanged = false;
        await page.route(
          target.origin + "/auth/v1/token?grant_type=pkce",
          async (route) => {
            if (route.request().method() !== "POST") return route.continue();
            const body = route.request().postDataJSON();
            const digest = await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(body.code_verifier),
            );
            assert.equal(Buffer.from(digest).toString("base64url"), challenge);
            assert.equal(body.auth_code, code);
            exchanged = true;
            return route.fulfill({
              headers: { "access-control-allow-origin": origin },
              json: member.session,
            });
          },
        );
        redirect.searchParams.set("code", code);
        redirect.searchParams.set("marker", "pkce");
        await page.goto(redirect.href);
        await account(page).waitFor();
        assert.ok(exchanged);
        assert.equal(new URL(page.url()).search, "?marker=pkce");
      }
    }
    pass(
      "Google/GitHub PKCE redirects, browser verifier exchange and callback cleanup (external provider and token exchange simulated)",
    );
  } finally {
    await context.close();
  }
}

async function checkVault(browser, member, fixture) {
  const { context, page } = await openBrowserContext(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await page.goto(origin + "/?board=mine&entry=bookmark#vault");
    await login(page, member);
    assert.equal(new URL(page.url()).search, "?entry=bookmark");
    assert.equal(new URL(page.url()).hash, "#vault");
    const thumbnail = page.locator("img.thumbnail");
    await thumbnail.scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => document.querySelector("img.thumbnail")?.naturalWidth > 0,
    );
    const thumb = await thumbnail.getAttribute("src");
    assert.ok(
      thumb.startsWith("blob:"),
      "Member thumbnail uses a protected blob",
    );
    await noHorizontalOverflow(page);
    await thumbnail.click();
    await page.waitForFunction(
      () => document.querySelector("dialog img")?.naturalWidth > 0,
    );
    const full = await dialog(page).locator("img").getAttribute("src");
    assert.ok(full.startsWith("blob:"));
    await button(dialog(page), "Browser fixture connection").click();
    await dialog(page)
      .getByRole("heading", { name: "Browser fixture connection" })
      .waitFor();
    await page.waitForFunction((url) => window.revokedImages.has(url), full);
    assert.equal(await thumbnail.getAttribute("src"), thumb);
    await page.keyboard.press("Escape");
    await button(page, "Notes").click();
    await page.waitForFunction((url) => window.revokedImages.has(url), thumb);
    await button(page, "All memories").click();
    await page
      .getByRole("heading", { name: "Browser fixture connection" })
      .click();
    await editAndDelete(page, fixture);
    await logout(page);
    await page.reload();
    await button(page, "Get started").waitFor();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), sessionKey),
      null,
    );
    assert.equal(
      await page
        .getByText("Browser fixture screenshot", { exact: true })
        .count(),
      0,
    );
    pass(
      "Member login, mobile vault, private image URL revocation, related memories, stale-edit rejection, persisted changes, confirmed deletion and sign-out",
    );
  } finally {
    await context.close();
  }
}

async function editAndDelete(page, fixture) {
  const modal = dialog(page);
  await button(modal, "Edit memory").click();
  await modal.getByLabel("Title", { exact: true }).fill("Stale browser draft");
  assert.ifError(
    (
      await admin
        .from("items")
        .update({ summary: "Updated by another editor" })
        .eq("id", fixture.note)
    ).error,
  );
  await button(modal, "Save changes").click();
  await modal
    .getByRole("alert")
    .getByText(/may have changed/i)
    .waitFor();
  await button(modal, "Cancel").click();
  await button(modal, "Edit memory").click();
  await modal
    .getByLabel("Title", { exact: true })
    .fill("Updated browser fixture");
  assert.equal(
    await modal.getByRole("textbox", { name: /^Summary\b/ }).inputValue(),
    "Updated by another editor",
  );
  await button(modal, "Save changes").click();
  await modal.waitFor({ state: "detached" });
  const updated = page.getByRole("heading", {
    name: "Updated browser fixture",
  });
  await updated.click();
  const stored = await admin
    .from("items")
    .select("title,is_public")
    .eq("id", fixture.note)
    .single();
  assert.ifError(stored.error);
  assert.equal(stored.data.title, "Updated browser fixture");
  assert.equal(stored.data.is_public, false);
  await button(modal, "Delete memory").click();
  await button(modal, "Cancel").click();
  await modal
    .getByRole("heading", { name: "Updated browser fixture" })
    .waitFor();
  await button(modal, "Delete memory").click();
  await button(modal, "Confirm delete").click();
  await modal.waitFor({ state: "detached" });
  await page
    .getByRole("heading", { name: "Updated browser fixture" })
    .waitFor({ state: "detached" });
  const removed = await admin.from("items").select("id").eq("id", fixture.note);
  assert.ifError(removed.error);
  assert.equal(removed.data.length, 0);
}

const browser = await chromium.launch();
try {
  const group = process.argv[2] ?? "all";
  assert.ok(["all", "visitor", "auth", "vault"].includes(group));
  if (group === "all" || group === "visitor") await visitor(browser);
  if (group === "all" || group === "auth") {
    await withTestMembers(1, async ([member]) => {
      await legacyGuest(browser);
      await oauth(browser, member);
      await checkEmailFlows(browser, member);
      await checkCrossDeviceRecovery(browser, member);
    });
  }
  if (group === "all" || group === "vault") {
    await withTestMembers(1, async ([member]) => {
      const fixture = await privateFixtures(member);
      try {
        await checkVault(browser, member, fixture);
      } finally {
        assert.ifError(
          (await admin.storage.from("captures").remove([fixture.path])).error,
        );
      }
    });
  }
} finally {
  await browser.close();
}
