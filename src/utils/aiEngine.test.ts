import { describe, it, expect, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  canUseAI,
  classifyCategory,
  describeAIError,
  extractTasksFromNote,
  getEffectiveApiKey,
} from "./aiEngine";
import type { CustomizationConfig } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("aiEngine", () => {
  const baseConfig: CustomizationConfig = {
    qColors: {
      "urgent-important": "",
      "important-not-urgent": "",
      "urgent-not-important": "",
      "not-urgent-not-important": "",
    },
    cardBackground: "white",
    pinType: "pin",
  };

  const reply = (content: string) =>
    vi.mocked(invoke).mockResolvedValueOnce(JSON.stringify({ choices: [{ message: { content } }] }));
  const config = { ...baseConfig, aiProvider: "ollama" } as const;

  it.each([
    ["不重要不紧急", "not-urgent-not-important"],
    ["不紧急且不重要", "not-urgent-not-important"],
    ["重要但不紧急", "important-not-urgent"],
    ["紧急不重要", "urgent-not-important"],
    ["不重要，紧急", "urgent-not-important"],
    ["重要且紧急", "urgent-important"],
    ["`not-urgent-not-important`", "not-urgent-not-important"],
    ["URGENT-NOT-IMPORTANT", "urgent-not-important"],
  ])("classifies %s consistently for individual tasks and notes", async (input, category) => {
    reply(input);
    expect(await classifyCategory(config, "Task", "")).toBe(category);
    reply(JSON.stringify([{ title: "Task", category: input }]));
    expect((await extractTasksFromNote(config, "Task"))[0].category).toBe(category);
  });

  it("keeps the original response and parser snippets out of the error log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      reply("private note, malformed JSON");
      await expect(extractTasksFromNote(config, "Task")).rejects.toThrow("JSON_PARSE_FAILED");
      expect(log).toHaveBeenCalledOnce();
      expect(log.mock.calls[0].map(String).join(" ")).not.toContain("private note");
    } finally {
      log.mockRestore();
    }
  });

  describe("getEffectiveApiKey", () => {
    it("should return provider-specific key from providerApiKeys if present", () => {
      const config: CustomizationConfig = {
        ...baseConfig,
        aiProvider: "openai",
        providerApiKeys: {
          openai: "sk-openai-123",
          deepseek: "sk-deepseek-456",
        },
        aiApiKey: "fallback-key",
      };
      expect(getEffectiveApiKey(config)).toBe("sk-openai-123");
    });

    it("should fall back to legacy aiApiKey if providerApiKeys has no entry", () => {
      const config: CustomizationConfig = {
        ...baseConfig,
        aiProvider: "openai",
        providerApiKeys: {},
        aiApiKey: "legacy-key",
      };
      expect(getEffectiveApiKey(config)).toBe("legacy-key");
    });

    it("should return undefined when no key is set", () => {
      const config: CustomizationConfig = {
        ...baseConfig,
        aiProvider: "openai",
      };
      expect(getEffectiveApiKey(config)).toBeUndefined();
    });
  });

  describe("canUseAI", () => {
    it("accepts saved provider keys with no legacy key and rejects whitespace", () => {
      expect(
        canUseAI({
          ...baseConfig,
          aiProvider: "deepseek",
          providerApiKeys: { deepseek: "saved-key" },
        }),
      ).toBe(true);
      expect(
        canUseAI({ ...baseConfig, aiProvider: "deepseek", providerApiKeys: { deepseek: "  " } }),
      ).toBe(false);
    });
    it("should allow opencode and ollama without an API key", () => {
      const opencodeConfig: CustomizationConfig = {
        ...baseConfig,
        aiProvider: "opencode",
      };
      expect(canUseAI(opencodeConfig)).toBe(true);

      const ollamaConfig: CustomizationConfig = {
        ...baseConfig,
        aiProvider: "ollama",
      };
      expect(canUseAI(ollamaConfig)).toBe(true);
    });

    it("should require an API key for openai, anthropic, and deepseek", () => {
      const openaiWithoutKey: CustomizationConfig = {
        ...baseConfig,
        aiProvider: "openai",
      };
      expect(canUseAI(openaiWithoutKey)).toBe(false);

      const openaiWithKey: CustomizationConfig = {
        ...baseConfig,
        aiProvider: "openai",
        aiApiKey: "sk-123",
      };
      expect(canUseAI(openaiWithKey)).toBe(true);
    });
  });

  describe("describeAIError", () => {
    it("should describe API_KEY_MISSING in Chinese and English", () => {
      expect(describeAIError(new Error("API_KEY_MISSING"), "zh-CN")).toContain("API Key");
      expect(describeAIError(new Error("API_KEY_MISSING"), "en")).toContain("API key");
    });

    it("should describe quota and auth errors correctly", () => {
      expect(describeAIError("E_HTTP_401", "zh-CN")).toContain("Key 无效或已失效");
      expect(describeAIError("E_HTTP_429", "zh-CN")).toContain("额度不足或请求受限");
      expect(describeAIError("insufficient_quota", "en")).toContain("quota is exhausted");
    });

    it("should describe network and timeout errors", () => {
      expect(describeAIError("E_NETWORK: timed out", "zh-CN")).toContain("无法连接 AI 服务");
      expect(describeAIError("connect error", "en")).toContain("Could not reach the AI service");
    });

    it("should describe model not found errors (404)", () => {
      expect(describeAIError("E_HTTP_404", "zh-CN")).toContain("模型或接口地址不存在");
      expect(describeAIError("model_not_found", "en")).toContain(
        "The model or endpoint was not found",
      );
    });

    it("should describe unsupported parameter errors (400)", () => {
      expect(describeAIError("E_HTTP_400", "zh-CN")).toContain("当前模型不接受某个请求参数");
      expect(describeAIError("unsupported_parameter", "en")).toContain(
        "rejected a request parameter",
      );
    });

    it("should describe token limit errors", () => {
      expect(describeAIError("E_TOKEN_LIMIT", "zh-CN")).toContain("模型输出上限不足");
      expect(describeAIError("max length reached", "en")).toContain(
        "output token limit is too low",
      );
    });

    it("should format unknown generic errors safely", () => {
      const err = describeAIError("some custom random error", "zh-CN");
      expect(err).toContain("AI 请求失败：some custom random error");

      const emptyErr = describeAIError("", "zh-CN");
      expect(emptyErr).toContain("AI 请求失败：未知错误");

      const emptyErrEn = describeAIError("", "en");
      expect(emptyErrEn).toContain("AI request failed: unknown error");
    });
  });
});
