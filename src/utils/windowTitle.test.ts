import { describe, expect, it } from "vitest";
import { applyWindowTitle } from "./windowTitle";

describe("applyWindowTitle", () => {
  it("标题权限被拒绝时不会抛出", async () => {
    await expect(
      applyWindowTitle("橦云手帐", async () => {
        throw new Error("Command plugin:window|set_title not allowed by ACL");
      }),
    ).resolves.toBeUndefined();
  });

  it("成功时会把标题交给系统窗口", async () => {
    let seen = "";
    await applyWindowTitle("橦云手帐", async (title) => {
      seen = title;
    });
    expect(seen).toBe("橦云手帐");
  });
});
