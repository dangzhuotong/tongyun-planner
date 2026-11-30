import { describe, expect, it } from "vitest";
import html from "../../public/external-player.html?raw";
import script from "../../public/external-player.js?raw";
import defaultsRaw from "../../src-tauri/capabilities/default.json?raw";
import playerRaw from "../../src-tauri/capabilities/external-player.json?raw";

describe("external player shell", () => {
  it("关闭按钮调用独立命令，不把外部页面嵌进主窗口", () => {
    expect(html).toContain('id="close"');
    expect(html).toContain('aria-label="关闭"');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toContain("<iframe");
    expect(script).toContain('invoke("set_external_player"');
    expect(script).toContain("url: null");
    expect(script).not.toContain("youtube.com");
    expect(script).not.toContain("bilibili.com");
  });

  it("主窗口和挂件允许设置标题，外部小窗标题栏单独授权", () => {
    const defaults = JSON.parse(defaultsRaw) as { permissions: string[]; windows: string[] };
    const player = JSON.parse(playerRaw) as { windows?: string[]; webviews?: string[] };
    expect(defaults.permissions).toContain("core:window:allow-set-title");
    expect(defaults.windows).toEqual(expect.arrayContaining(["main", "widget"]));
    expect(player.webviews).toEqual(["external-player-shell"]);
    expect(player.windows ?? []).toEqual([]);
  });
});
