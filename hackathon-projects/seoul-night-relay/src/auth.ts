/** Timing-tolerant comparison for bearer / header tokens. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const max = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < max; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

export function extractRelayToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (header) {
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) return match[1].trim();
  }
  const alt = request.headers.get("X-Relay-Token");
  return alt?.trim() ? alt.trim() : null;
}

export function isAuthorized(request: Request, relayToken: string | undefined): boolean {
  if (!relayToken) return false;
  const provided = extractRelayToken(request);
  if (provided === null) return false;
  return timingSafeEqualString(provided, relayToken);
}

export function unauthorized(): Response {
  return jsonError(401, "Unauthorized");
}

export function jsonError(status: number, error: string, extra?: Record<string, unknown>): Response {
  return Response.json({ ok: false, error, ...extra }, { status });
}
