import { randomUUID } from "node:crypto";
import { ensureSandboxHeaders } from "./headers.js";
import { assertAllowedCredentialUrl } from "./url-policy.js";

// Cursor credentials must never follow a redirect or go to a box URL.
export function backendPost(method, { accessToken, teamId }, body, signal, contentType = "application/json") {
  const base = assertAllowedCredentialUrl(process.env.CURSOR_API_BASE_URL || "https://api2.cursor.sh", { kind: "backend" });
  return fetch(`${base}/aiserver.v1.GrokBotService/${method}`, {
    method: "POST", redirect: "error", signal, body,
    headers: {
      ...ensureSandboxHeaders(accessToken), "content-type": contentType,
      "x-cursor-client-os": process.platform, "x-cursor-client-source": "sand-desktop",
      "x-ghost-mode": "true", "x-request-id": randomUUID(),
      ...(teamId === undefined ? {} : { "x-cursor-team-id": teamId }),
    },
  });
}

// gbapp.txt:1738 (ProtoJSON bytes), :3867 (UTF-8 JSON entry bodies).
// A row without a body (body_omitted, blob-only) ends the page: callers get the complete rows
// before it, oldest first, and must not read or advance past `incomplete.seq`.
export function transcriptPage(response) {
  const rows = (response.entries ?? []).map(row => {
    // Number(null) and Number("") are 0, which would sort a seq-less row first.
    const seq = typeof row?.seq === "number" || (typeof row?.seq === "string" && row.seq.trim()) ? Number(row.seq) : NaN;
    if (!Number.isFinite(seq)) throw new Error("Backend transcript entry has no valid seq; cannot order the page");
    return { row, seq };
  }).sort((a, b) => a.seq - b.seq);
  const entries = [];
  for (const { row, seq } of rows) {
    if (!row.body) {
      return { entries, incomplete: { seq, ...(typeof row.entryId === "string" && row.entryId ? { entryId: row.entryId } : {}) } };
    }
    let entry;
    try { entry = JSON.parse(Buffer.from(row.body, "base64").toString("utf8")); } catch { /* invalid entry */ }
    const id = entry?.id || row.entryId;
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof id !== "string" || !id) {
      throw new Error("Backend transcript contains an invalid entry body");
    }
    entries.push({ ...entry, id, seq });
  }
  return { entries };
}
