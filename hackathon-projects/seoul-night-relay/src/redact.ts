/** Strip secret material from strings that may be logged or returned to clients. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret) continue;
    out = out.split(secret).join("[REDACTED]");
  }
  // Seoul error pages sometimes embed the request URL, including the key path segment.
  out = out.replace(/https?:\/\/[^/\s]+\/[^/\s]+\/(json|xml)\//gi, "http://openapi.seoul.go.kr:8088/[REDACTED]/$1/");
  return out;
}

export function uniqueSecrets(...values: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}
