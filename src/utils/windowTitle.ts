/** 设置窗口标题。ACL 拒绝是异步的，必须吞掉，避免变成未处理的 rejection。 */
export async function applyWindowTitle(
  title: string,
  setTitle: (title: string) => Promise<unknown>,
): Promise<void> {
  if (typeof document !== "undefined") {
    document.title = title;
  }
  try {
    await setTitle(title);
  } catch {
    // 桌面权限未放开，或当前不是 Tauri 窗口。
  }
}
