import { describe, expect, it } from "vitest";
import { buildAgentConnectPrompt } from "./agentConnectPrompt";

const PLACEHOLDER_SCRIPT = "<path-to-tongyun-planner>/scripts/planner-mcp-stdio.mjs";

describe("buildAgentConnectPrompt", () => {
  it("includes the visible token and the local MCP script", () => {
    const prompt = buildAgentConnectPrompt("abc123");
    expect(prompt).toContain("Authorization: Bearer abc123");
    expect(prompt).toContain("http://127.0.0.1:17321/v1/agent");
    expect(prompt).toContain("scripts/planner-mcp-stdio.mjs");
    expect(prompt).toContain('"TONGYUN_PLANNER_AGENT_TOKEN": "abc123"');
  });

  it("keeps a placeholder when the token is no longer on screen", () => {
    expect(buildAgentConnectPrompt("  ")).toContain("<贴上刚创建的令牌>");
  });

  it.each([
    ["zh", false, "请把 <path-to-tongyun-planner> 替换为本机 tongyun-planner 仓库的绝对路径"],
    [
      "en",
      true,
      "Replace <path-to-tongyun-planner> with the absolute path of your local tongyun-planner repository",
    ],
  ] as const)(
    "uses a generic MCP script path with replacement guidance (%s)",
    (_lang, english, guidance) => {
      const prompt = buildAgentConnectPrompt("abc123", english);
      expect(prompt).toContain(PLACEHOLDER_SCRIPT);
      expect(prompt).toContain(guidance);
      // 不应泄露任何个人机器上的绝对路径
      expect(prompt).not.toMatch(/\/Users\//);
      expect(prompt).not.toMatch(/\/home\//);
      expect(prompt).not.toMatch(/[A-Za-z]:\\+Users\\+/);
      expect(prompt).not.toContain("tongyun-work");
    },
  );
});
