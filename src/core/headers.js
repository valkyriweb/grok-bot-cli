import { grokBotAppVersion } from "./app-session.js";

export function normalizeHeaderMap(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value == null || value === "") continue;
    out[String(key).toLowerCase()] = String(value);
  }
  return out;
}

export function parseGatewayHeaders(raw) {
  if (raw == null || String(raw).trim() === "") return {};
  const parsed = JSON.parse(String(raw));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("GROK_BOT_GATEWAY_HEADERS must be a JSON object");
  }
  return normalizeHeaderMap(parsed);
}

export function headersFromEnsureSandbox(body) {
  if (!body || typeof body !== "object") return {};
  const mapped = normalizeHeaderMap(body.gatewayHeaders || body.gateway_headers);
  if (Object.keys(mapped).length) return mapped;
  const headers = {};
  // Grok Bot 1.11+: the anyrun router needs the gateway port token, or it answers
  // 404 "The request could not be routed".
  const portToken = body.gatewayPortToken || body.gateway_port_token;
  if (portToken) headers["x-anyrun-port-token"] = String(portToken);
  const token = body.anyrunNetworkToken || body.anyrun_network_token || body.networkToken;
  if (token) headers["x-anyrun-network-token"] = String(token);
  return headers;
}

export function headersFromEnv() {
  return parseGatewayHeaders(process.env.GROK_BOT_GATEWAY_HEADERS);
}

export function mergeGatewayHeaders(sessionHeaders, envHeaders) {
  return { ...(sessionHeaders || {}), ...(envHeaders || {}) };
}

export function requestHeaders(session) {
  return {
    "content-type": "application/json",
    authorization: "Bearer " + session.gatewayToken,
    ...(session.gatewayHeaders || {}),
  };
}

export function ensureSandboxHeaders(accessToken) {
  return {
    "content-type": "application/json",
    "connect-protocol-version": "1",
    authorization: "Bearer " + accessToken,
    "x-cursor-client-type": "sand",
    "x-cursor-client-version": process.env.SAND_CLIENT_VERSION || grokBotAppVersion() || "0.20.0",
    "x-sand-box-namespace": process.env.SAND_BOX_NAMESPACE || "prod",
  };
}
