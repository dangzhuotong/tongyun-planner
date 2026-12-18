// Console output can be captured in an exported diagnostic file. Keep credentials out
// of both, and never serialize arbitrary objects (e.g. a full sync snapshot).
export function redactLogText(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[^\s"',;]+/gi, "$1 [redacted]")
    .replace(/\b(sk-[\w-]{8,})\b/g, "[redacted]")
    .replace(/((?:api[-_]?key|access_token|password)["']?\s*[:=]\s*["']?)[^"'&\s,}]+/gi, "$1[redacted]");
}

function logValue(value: unknown): string {
  if (value instanceof Error) return redactLogText(value.stack || value.message);
  if (typeof value === "object" && value !== null) return "[object]";
  return redactLogText(String(value));
}

// Resolve the output at call time so installDiagnosticLog can still capture errors.
export const logger = {
  error(message: string, ...details: unknown[]) {
    globalThis.console.error(redactLogText(message), ...details.map(logValue));
  },
  warn(message: string, ...details: unknown[]) {
    globalThis.console.warn(redactLogText(message), ...details.map(logValue));
  },
  debug(message: string) {
    if (import.meta.env?.DEV) globalThis.console.debug(redactLogText(message));
  },
};
