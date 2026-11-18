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
export function transcriptPage(response) {
  const rows = response.entries ?? [];
  const entries = rows.map(row => {
    if (!row.body) throw new Error("Backend transcript entry body unavailable; cannot return a complete page");
    let entry;
    try { entry = JSON.parse(Buffer.from(row.body, "base64").toString("utf8")); } catch { /* invalid entry */ }
    const id = entry?.id || row.entryId;
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof id !== "string" || !id) {
      throw new Error("Backend transcript contains an invalid entry body");
    }
    return { ...entry, id, seq: Number(row.seq) };
  });
  return { entries: entries.sort((a, b) => a.seq - b.seq) };
}
