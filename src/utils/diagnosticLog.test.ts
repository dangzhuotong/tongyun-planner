import { describe, expect, it, vi } from "vitest";
import { logger } from "./logger";
import { formatDiagnosticMessage } from "./diagnosticLog";

describe("diagnostic log lines", () => {
  it("collapses whitespace before the line is queued", () => {
    expect(formatDiagnosticMessage("a\n\nb")).toBe("a b");
    expect(formatDiagnosticMessage(` ${"x".repeat(2_100)} `).length).toBe(2_000);
  });
});

it("redacts credentials before diagnostics can be exported", () => {
  const result = formatDiagnosticMessage(
    'Bearer my-token api_key=secret&x=1 {"password":"private"} sk-abcdefghijkl',
  );
  expect(result).toContain("Bearer [redacted]");
  expect(result).toContain("&x=1");
  expect(result).not.toMatch(/secret|my-token|private|sk-abc/);
});

it("still reports an error to a later console handler without dumping raw objects", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    logger.error("sync failed", new Error("Bearer my-token"), { notes: "personal note" });
    expect(error).toHaveBeenCalledOnce();
    const message = error.mock.calls[0].join(" ");
    expect(message).toContain("sync failed");
    expect(message).toContain("Bearer [redacted]");
    expect(message).not.toMatch(/my-token|personal note/);
  } finally {
    error.mockRestore();
  }
});
