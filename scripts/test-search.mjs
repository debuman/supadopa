import "./test-target.mjs";
// Integration suite. All fixture rows are private and removed in finally.
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

function client() {
  return createClient(
    process.env.VITE_SUPABASE_URL,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
const db = client(),
  other = client();
const fixtures = [
  [
    "analysis",
    "PHP2Shell Vulnerability Analysis",
    "A technical review of a software release.",
    ["audit", "research"],
    "note",
  ],
  [
    "route",
    "From request to Postgres",
    "How traffic gets through the API gateway and connection pool into the database.",
    ["architecture", "routing"],
    "image",
  ],
  [
    "guide",
    "Choosing connection pools",
    "Use a pool to reuse connections.",
    ["pooling"],
    "url",
  ],
  [
    "dog",
    "Golden retriever in a meadow",
    "A friendly dog playing in green grass.",
    ["pet"],
    "image",
  ],
  [
    "tag",
    "Release checklist",
    "Review the release with the team.",
    ["verification"],
    "note",
  ],
  [
    "character",
    "Walter White",
    "A character portrait with glasses and a hat.",
    ["breaking bed", "television"],
    "image",
  ],
  [
    "film",
    "The Godfather",
    "Film poster featuring Don Vito Corleone.",
    ["poster"],
    "image",
  ],
  [
    "landmark",
    "Eiffel Tower",
    "A photo of the named landmark.",
    ["landmark"],
    "image",
  ],
  ["draft", "Invisible draft", "Still being indexed.", ["testing"], "note"],
];
const ids = new Map();
const cases = [];
function test(name, query, opts, check) {
  cases.push({ name, query, opts, check });
}
const first = (key) => (rows) => assert.equal(rows[0]?.id, ids.get(key));
const none = (rows) => assert.equal(rows.length, 0);
const kw = { semantic_weight: 0, full_text_weight: 1 };
test(
  "complete title",
  "PHP2Shell Vulnerability Analysis",
  {},
  first("analysis"),
);
test("uppercase prefix", "VUL", kw, first("analysis"));
test("long prefix", "vulnerabili", kw, first("analysis"));
test("multiple prefixes", "php2 vul ana", kw, first("analysis"));
test("reordered prefixes", "ana php2", kw, first("analysis"));
test("misspelled title word", "vulnerabilty", kw, first("analysis"));
test("typo plus correct word", "vulnerabilty analysis", kw, first("analysis"));
test("tag prefix", "verific", kw, first("tag"));
test("explicit tag", "#verification", {}, first("tag"));
test("explicit tag excludes title-only matches", "#meadow", {}, none);
test("source hostname", "reference.example.org", kw, first("guide"));
test("source path", "pool-settings", kw, first("guide"));
test("OCR text", "diagram legend", kw, first("route"));
test(
  "semantic paraphrase",
  "how traffic gets routed to postgres",
  { semantic_weight: 1, full_text_weight: 0 },
  first("route"),
);
test("phrase matches order", '"vulnerability analysis"', {}, first("analysis"));
test("reversed phrase", '"analysis vulnerability"', {}, none);
test(
  "exclusion honored by semantic branch",
  "golden retriever -meadow",
  {},
  none,
);
test("OR includes both", "php2shell OR meadow", kw, (rows) =>
  assert.deepEqual(
    new Set(rows.map((r) => r.id)),
    new Set([ids.get("analysis"), ids.get("dog")]),
  ),
);
test(
  "type allows match",
  "connection",
  { ...kw, item_type: "url" },
  first("guide"),
);
test("type removes all matches", "vulnerability", { item_type: "image" }, none);
test("unrelated animal", "cat", {}, none);
test("unknown identifier", "qzxwbyrj", {}, none);
test("processing rows hidden", "Invisible draft", kw, none);
test(
  "other guest cannot search fixtures",
  "vulnerability",
  { other: true },
  none,
);
test(
  "private rows absent on live board",
  "vulnerability",
  { only_public: true },
  (rows) => assert.ok(!rows.some((r) => [...ids.values()].includes(r.id))),
);
test("only punctuation", "!!!", {}, none);
test("fullwidth query normalization", "ＰＨＰ２", kw, first("analysis"));
test(
  "type filter before top 24",
  "pagewindow",
  { ...kw, item_type: "url" },
  first("deep-link"),
);
test("unfiltered window has 24 stronger matches", "pagewindow", kw, (rows) => {
  assert.equal(rows.length, 24);
  assert.ok(rows.every((row) => row.item_type === "note"));
});
test("Korean title keyword", "회의록", kw, first("korean"));
test("tag case folding", "#VERIFICATION", kw, first("tag"));
test(
  "unmatched second word blocks fuzzy recovery",
  "vulnerabilty zebras",
  kw,
  none,
);
test("keyword mode reports spelling evidence", "vulnerabilty", kw, (rows) => {
  assert.equal(rows[0]?.match_reason, "Similar spelling");
  assert.equal(rows[0]?.semantic_rank, null);
});
test(
  "semantic mode reports vector evidence",
  "how traffic gets routed to postgres",
  { semantic_weight: 1, full_text_weight: 0 },
  (rows) => {
    assert.equal(rows[0]?.match_reason, "Semantic");
    assert.equal(rows[0]?.keyword_rank, null);
  },
);
test("genre retrieves character portrait", "drama", kw, (rows) =>
  assert.ok(rows.some((r) => r.id === ids.get("character"))),
);
test("medium retrieves character portrait", "tv", kw, (rows) =>
  assert.ok(rows.some((r) => r.id === ids.get("character"))),
);
test("series retrieves character portrait", "Breaking Bad", kw, (rows) =>
  assert.ok(rows.some((r) => r.id === ids.get("character"))),
);
test(
  "natural English viewing memory",
  "Help me find an American TV show I watched.",
  {},
  first("character"),
);
test(
  "Korean conversational recall",
  "전에 봤던 미국 TV 드라마 찾아줘",
  {},
  first("character"),
);
test(
  "named landmark via conversational location",
  "Help me find the landmark I saw in Paris.",
  {},
  first("landmark"),
);
test("explicit tag stays literal", "#drama", kw, none);
test(
  "context respects private owner",
  "Breaking Bad",
  { ...kw, other: true },
  none,
);
test(
  "context respects item type",
  "Walter White",
  { ...kw, item_type: "url" },
  none,
);
test("literal supplied television tag", "#television", kw, (rows) =>
  assert.ok(rows.some((r) => r.id === ids.get("character"))),
);
test(
  "TV alias with no AI context",
  "tv",
  { ...kw, item_type: "url" },
  first("legacy-tv"),
);
test(
  "short typo with independent exact word",
  "Breaking Bad",
  { ...kw, item_type: "url" },
  first("legacy-tv"),
);
test(
  "short typo alone remains strict",
  "bad",
  { ...kw, item_type: "url" },
  none,
);
let passed = 0;
try {
  const owner = await db.auth.signInAnonymously(),
    guest = await other.auth.signInAnonymously();
  assert.ifError(owner.error);
  assert.ifError(guest.error);
  for (const [key, title, summary, tags, item_type] of fixtures) {
    const id = crypto.randomUUID();
    ids.set(key, id);
    const { error } = await db.from("items").insert({
      id,
      user_id: owner.data.user.id,
      title,
      summary,
      tags,
      item_type,
      content:
        key === "route" ? "Diagram legend: gateway, pool, database." : null,
      source_url:
        key === "guide"
          ? "https://reference.example.org/docs/pool-settings"
          : null,
    });
    assert.ifError(error);
    if (key !== "draft") {
      const res = await db.functions.invoke("ingest-item", {
        body: { item_id: id, curated: true },
      });
      if (res.error) {
        const response = res.error.context;
        throw Error(
          "Indexing fixture " +
            key +
            " failed: " +
            (response?.status ?? "network") +
            " " +
            ((await response?.text?.()) ?? ""),
        );
      }
    }
  }
  // The URL must be found even when 26 stronger note titles fill the first page.
  const overflow = Array.from({ length: 26 }, (_, n) => [
    "page-" + n,
    "pagewindow",
    "note",
    "",
  ]);
  overflow.push(
    ["deep-link", "Archive resource", "url", "Pagewindow"],
    ["korean", "디자인 회의록", "note", ""],
  );
  const rows = overflow.map(([key, title, item_type, summary]) => {
    const id = crypto.randomUUID();
    ids.set(key, id);
    return {
      id,
      title,
      item_type,
      summary,
      status: "ready",
      user_id: owner.data.user.id,
    };
  });
  const legacyId = crypto.randomUUID();
  ids.set("legacy-tv", legacyId);
  rows.push({
    id: legacyId,
    title: "Archived clip",
    summary: "A saved broadcast.",
    search_context: "",
    tags: ["television", "breaking bed"],
    item_type: "url",
    status: "ready",
    user_id: owner.data.user.id,
  });
  const extra = await db.from("items").insert(rows, { defaultToNull: false });
  assert.ifError(extra.error);
  for (const { name, query, opts, check } of cases) {
    const { other: useOther, ...body } = opts;
    const { data, error } = await (useOther ? other : db).functions.invoke(
      "search-items",
      {
        body: {
          query,
          only_public: false,
          semantic_weight: 0.5,
          full_text_weight: 0.5,
          ...body,
        },
      },
    );
    assert.ifError(error);
    try {
      check(data.results);
      passed++;
      console.log("PASS", name);
    } catch (failure) {
      console.error("FAIL", name, failure.message);
    }
  }
  console.log(passed + "/" + cases.length + " passed");
  if (passed !== cases.length) process.exitCode = 1;
} finally {
  if (ids.size) {
    const { error } = await db
      .from("items")
      .delete()
      .in("id", [...ids.values()]);
    assert.ifError(error);
  }
}
