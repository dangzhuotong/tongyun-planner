import { describe, expect, it } from "vitest";
import capability from "../../src-tauri/capabilities/default.json";

describe("startup window ACL", () => {
  it("allows set_title for the windows that rename themselves on launch", () => {
    expect(capability.windows).toEqual(expect.arrayContaining(["main", "widget"]));
    expect(capability.permissions).toContain("core:window:allow-set-title");
  });
});
