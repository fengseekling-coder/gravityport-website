import { applySecurityHeaders } from "./headers.js";
import { analyticsDayKey } from "./util.js";

// A native Windows uninstaller posts the SHA-256 digest of its random
// installation ID. An uninstall must never create an install or record activity.
export async function recordWindowsUninstall(request, db, now = Date.now()) {
  const headers = new Headers({ "cache-control": "no-store" });
  applySecurityHeaders(headers);
  if (request.method !== "POST") {
    headers.set("allow", "POST");
    return new Response(null, { status: 405, headers });
  }
  const hex = request.headers.get("X-GravityPort-Install-Digest") || "";
  if (!/^[0-9a-f]{64}$/.test(hex)) return new Response(null, { status: 400, headers });
  const digest = Uint8Array.from(hex.match(/../g), (pair) => Number.parseInt(pair, 16));
  try {
    await db.prepare("UPDATE windows_install_lifecycle SET uninstalled_day = ? WHERE dedup_hash = ? AND uninstalled_day IS NULL")
      .bind(analyticsDayKey(now), digest.buffer).run();
  } catch {
    return new Response(null, { status: 503, headers });
  }
  // Unknown, repeated and newly recorded digests have the same response.
  return new Response(null, { status: 204, headers });
}
