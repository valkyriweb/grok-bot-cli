import test from "node:test";
import assert from "node:assert/strict";
import { transcriptPage } from "../src/core/backend-rpc.js";
import { formatTranscript } from "../src/core/format.js";
import { entryText, sourceEntryId, transcriptDelta, transcriptEntries } from "../src/core/transcript.js";

test("user messages read content, bot replies read message.content", () => {
  assert.equal(entryText({ kind: "message", role: "user", content: "hello" }), "hello");
  assert.equal(entryText({ kind: "send-message", message: { type: "text", content: "reply" } }), "reply");
  assert.equal(entryText({ kind: "tool-call" }), "");
});

test("direct string keys win over content, then content parts join", () => {
  assert.equal(entryText({ text: "direct", content: "ignored" }), "direct");
  assert.equal(entryText({ message: "plain", content: "ignored" }), "plain");
  assert.equal(entryText({ content: ["a", { text: "b" }, { content: "c" }, 4] }), "a\nb\nc");
  assert.equal(entryText({ content: { text: "obj" } }), "obj");
  assert.equal(entryText({ content: { other: 1 } }), '{"other":1}');
  assert.equal(entryText({ preview: "short…", content: [{ type: "text", text: "full body" }] }), "full body");
  assert.equal(entryText({ preview: "preview only" }), "preview only");
});

test("transcript containers expose their canonical entries list", () => {
  assert.deepEqual(transcriptEntries({ entries: [1], nextBeforeSeq: 2 }), [1]);
  assert.deepEqual(transcriptEntries({ nextBeforeSeq: 2 }), []);
  assert.deepEqual(transcriptEntries(null), []);
});

test("human transcript output truncates by default and --full preserves text", () => {
  const text = "x".repeat(450);
  const out = {
    target: { id: "bot-1", isGroup: false, name: "Researcher" },
    transcript: { entries: [{ id: "m1", role: "assistant", text }] },
  };
  assert.match(formatTranscript(out), /… \[\+50 chars; --full or --json for complete text\]$/);
  assert.match(formatTranscript(out, { full: true }), new RegExp(`${text}$`));
});

test("entryText never throws and normalizes malformed content to safe strings", () => {
  assert.equal(entryText({ content: { text: 5 } }), "5");
  assert.equal(entryText({ content: { flag: true } }), '{"flag":true}');
  assert.equal(entryText({ content: { v: 1n } }), "[unserializable]");
  assert.equal(entryText({ text: "a\ud800b" }), "a\ufffdb");
  assert.equal(entryText(null), "");
});

test("transcript delta uses opaque source ids and the true bounded tail", () => {
  const longId = "i".repeat(300);
  const entries = [
    { id: "old", text: "old" },
    { id: longId, kind: 7, text: "middle" },
    { id: "latest", text: "latest" },
  ];
  assert.equal(sourceEntryId(entries[1]), longId);
  assert.deepEqual(transcriptDelta({ entries }, { limit: 2 }), {
    cursor: "latest",
    entries: entries.slice(1),
    entryCount: 2,
    gapReset: false,
  });
});

test("transcript delta filters exclusively after a known cursor and keeps no-op cursor", () => {
  const entries = Array.from({ length: 45 }, (_, index) => ({ id: `m${index + 1}`, text: `message ${index + 1}` }));
  assert.deepEqual(transcriptDelta({ entries }, { after: "m43", limit: 45 }), {
    cursor: "m45",
    entries: entries.slice(43),
    entryCount: 2,
    gapReset: false,
  });
  assert.deepEqual(transcriptDelta({ entries }, { after: "m45", limit: 45 }), {
    cursor: "m45",
    entries: [],
    entryCount: 0,
    gapReset: false,
  });
});

test("transcript delta resets when trailing idless entries cannot advance the cursor", () => {
  const entries = [{ id: "seen", text: "seen" }, { text: "new but idless" }];
  assert.deepEqual(transcriptDelta({ entries }, { after: "seen", limit: 40 }), {
    cursor: "seen",
    entries,
    entryCount: 2,
    gapReset: true,
  });
});

test("transcript delta resets an unknown cursor with one bounded snapshot", () => {
  const entries = Array.from({ length: 45 }, (_, index) => ({ id: `m${index + 1}`, text: `message ${index + 1}` }));
  const delta = transcriptDelta({ entries }, { after: "bogus", limit: 40 });
  assert.equal(delta.gapReset, true);
  assert.equal(delta.entryCount, 40);
  assert.deepEqual(delta.entries, entries.slice(-40));
  assert.equal(delta.cursor, "m45");
});

const backendRow = (seq, id, extra = {}) => ({ seq, entryId: id, body: Buffer.from(JSON.stringify({ id, text: id })).toString("base64"), ...extra });

test("backend transcript rows are returned oldest first whatever order they arrive in", () => {
  const page = transcriptPage({ entries: [backendRow("10", "c"), backendRow("2", "a"), backendRow(3, "b")] });
  assert.deepEqual(page.entries.map(e => [e.id, e.seq]), [["a", 2], ["b", 3], ["c", 10]]);
  assert.equal(page.incomplete, undefined);
  assert.deepEqual(transcriptPage({}), { entries: [] });
});

test("a backend row without a body ends the page and the cursor stays before it", () => {
  for (const missing of [{ body: undefined, bodyOmitted: true }, { body: "", blobId: "blob" }]) {
    const page = transcriptPage({ entries: [backendRow("4", "d"), backendRow("3", "c", missing), backendRow("1", "a"), backendRow("2", "b")] });
    assert.deepEqual(page.entries.map(e => e.id), ["a", "b"]);
    assert.deepEqual(page.incomplete, { seq: 3, entryId: "c" });
    assert.deepEqual(transcriptDelta(page, { after: "a" }), {
      cursor: "b", entries: [page.entries[1]], entryCount: 1, gapReset: false, incomplete: { seq: 3, entryId: "c" },
    });
    assert.equal(transcriptDelta(page, { after: "b" }).cursor, "b");
    assert.equal(transcriptDelta(page).cursor, "b");
    assert.match(formatTranscript({ target: { id: "bot", name: "Bot" }, transcript: page }),
      /\[msg b\] b\n\ntranscript incomplete: entry c has no body from the backend; it and later entries are not shown$/);
  }
  const first = transcriptPage({ entries: [backendRow("1", "a", { body: undefined, entryId: undefined })] });
  assert.deepEqual(first, { entries: [], incomplete: { seq: 1 } });
  assert.equal(transcriptDelta(first).cursor, "");
  assert.match(formatTranscript({ target: { id: "bot", name: "Bot" }, transcript: first }), /\(no messages\)\n\ntranscript incomplete: entry seq 1 /);
});

test("backend transcript rows with a non-finite seq are rejected", () => {
  for (const seq of [undefined, null, "", " ", "abc", NaN, Infinity, "Infinity", {}]) {
    assert.throws(() => transcriptPage({ entries: [backendRow("1", "a"), backendRow(seq, "b")] }), /no valid seq/, String(seq));
  }
});
