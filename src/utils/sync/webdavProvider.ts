import { logger } from "../logger";
import type { SyncProvider, SyncData, SyncManifest, SyncCategory, SyncConflict } from "./types";
import {
  ALL_SYNC_CATEGORIES,
  PULL_CATEGORY_ORDER,
  SYNC_CATEGORY_FILES,
  getLocalManifest,
  getLocalCategoryVersion,
  bumpCategoryVersion,
  getCategoryPayload,
  applyCategoryPayload,
  mergeRemoteIntoLocal,
  isSampleTasksOnly,
  normalizeSyncData,
  getLocalSyncData,
  reconcileTasksAndCompleted,
  protectAgainstEmptyOverwrite,
} from "./types";
import type { CustomizationConfig, WebDavConfig } from "../../types";
import { invoke } from "@tauri-apps/api/core";
import { isDesktopRuntime, WEBDAV_REQUIRES_DESKTOP } from "../tauriRuntime";
import { importDecryptedSecrets, prepareConfigForUpload } from "./secretSync";
import { peekForceConfigPull, clearForceConfigPull } from "./syncSecretsPref";
import { categoryVersionAfterPull, shouldPullCategory } from "./pullDecision";
import {
  remoteFingerprint,
  getFingerprint,
  setFingerprint,
  isRemoteChanged,
  conflictBackupFileName,
} from "./conflict";
import { reconcileFingerprintDrift } from "./drift";

export type { SyncConflict } from "./types";

const SYNC_TIMEOUT = 30000;
const MANIFEST_FILE = "manifest.json";
const LEGACY_BACKUP_FILE = "tongyun_planner_backup.json";
const REMOTE_DIR = "TongYunPlanner/";

const isTauri = () => isDesktopRuntime();

function assertDesktopWebDav(): void {
  if (!isDesktopRuntime()) {
    throw new Error(WEBDAV_REQUIRES_DESKTOP);
  }
}

async function invokeWithTimeout<T>(
  cmd: string,
  args: Record<string, unknown>,
  ms = SYNC_TIMEOUT,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      invoke<T>(cmd, args),
      new Promise<T>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error("WebDAV timeout (" + ms / 1000 + "s)")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function statFile(
  config: WebDavConfig,
  filename: string,
): Promise<{ exists: boolean; etag: string | null; lastModified: string | null }> {
  if (!config.url || !config.username) throw new Error("WebDAV config incomplete");
  assertDesktopWebDav();
  return await invokeWithTimeout<{
    exists: boolean;
    etag: string | null;
    lastModified: string | null;
  }>("webdav_stat", {
    url: config.url,
    username: config.username,
    password: config.password || null,
    filename,
  });
}

export async function downloadWithMeta(
  config: WebDavConfig,
  filename: string,
): Promise<{ exists: boolean; content: string; etag: string | null; lastModified: string | null }> {
  if (!config.url || !config.username) throw new Error("WebDAV config incomplete");
  assertDesktopWebDav();
  const res = await invokeWithTimeout<{
    content: string;
    etag: string | null;
    lastModified: string | null;
  }>("webdav_download_meta", {
    url: config.url,
    username: config.username,
    password: config.password || null,
    filename,
  });
  return { exists: true, ...res };
}

export async function uploadWithMeta(
  config: WebDavConfig,
  filename: string,
  content: string,
): Promise<{ exists: boolean; etag: string | null; lastModified: string | null }> {
  if (!config.url || !config.username) throw new Error("WebDAV config incomplete");
  assertDesktopWebDav();
  return await invokeWithTimeout<{
    exists: boolean;
    etag: string | null;
    lastModified: string | null;
  }>("webdav_upload_meta", {
    url: config.url,
    username: config.username,
    password: config.password || null,
    filename,
    content,
  });
}

async function writeLocalBackup(
  kind: "daily" | "conflicts",
  fileName: string,
  content: string,
): Promise<string> {
  if (isTauri()) {
    try {
      return await invokeWithTimeout<string>("local_backup_write", {
        kind,
        fileName,
        content,
      });
    } catch (e) {
      logger.warn("[sync] local_backup_write failed:", e);
      return "";
    }
  }
  return "";
}

/**
 * 上传后记录的指纹必须与下次上传前 statFile（HEAD/PROPFIND）得到的指纹同源，
 * 否则部分服务器 PUT 响应里的 ETag 格式与 HEAD 不一致，会造成误报冲突。
 * 因此上传后再 stat 一次；stat 失败时退回 PUT 响应头，最后退回逻辑版本号。
 */
async function fingerprintAfterUpload(
  config: WebDavConfig,
  filename: string,
  uploadRes: { exists: boolean; etag: string | null; lastModified: string | null },
  localVersion: number,
): Promise<string> {
  try {
    const meta = await statFile(config, filename);
    const fp = remoteFingerprint(meta, localVersion);
    if (fp) return fp;
  } catch (e) {
    logger.warn("[sync] stat after upload failed:", e);
  }
  return remoteFingerprint(uploadRes, localVersion) || "v:" + localVersion;
}

async function uploadFile(config: WebDavConfig, filename: string, content: string): Promise<void> {
  await uploadWithMeta(config, filename, content);
}

async function downloadFile(config: WebDavConfig, filename: string): Promise<string> {
  const file = await downloadWithMeta(config, filename);
  return file.content;
}

async function ensureDir(config: WebDavConfig, dirname: string): Promise<void> {
  if (!config.url || !config.username) return;

  assertDesktopWebDav();
  await invokeWithTimeout("webdav_mkcol", {
    url: config.url,
    username: config.username,
    password: config.password || null,
    dirname,
  });
}

/** Cloud ciphertext for config uploads. A network error aborts the upload instead of dropping it. */
async function readRemoteSecretEnvelope(config: WebDavConfig): Promise<unknown> {
  const json = await tryDownload(config, REMOTE_DIR + SYNC_CATEGORY_FILES.config);
  if (!json) return undefined;
  try {
    const parsed = JSON.parse(json) as { encryptedSecrets?: unknown };
    if (!parsed || typeof parsed !== "object") return undefined;
    return parsed.encryptedSecrets;
  } catch {
    return undefined;
  }
}

async function tryDownload(config: WebDavConfig, filename: string): Promise<string | null> {
  try {
    return await downloadFile(config, filename);
  } catch (e: any) {
    // Tauri invoke rejects with a plain string, not an Error object
    const msg = typeof e === "string" ? e : e?.message || "";
    if (msg.startsWith("E_NOT_FOUND")) return null;
    throw e;
  }
}

function assertCategoryPayload(cat: SyncCategory, payload: unknown): void {
  const valid =
    cat === "config"
      ? payload === null || (typeof payload === "object" && !Array.isArray(payload))
      : Array.isArray(payload);
  if (!valid) throw new Error(`云端 ${cat} 数据无效，已保留本机数据，请重新同步。`);
}

export class WebDAVProvider implements SyncProvider {
  readonly type = "webdav" as const;
  readonly displayName = "坚果云 WebDAV";
  private config: WebDavConfig | null = null;

  constructor(
    config?: WebDavConfig,
    private readonly onCategoryApplied?: (category: SyncCategory) => void,
  ) {
    this.config = config || null;
  }

  private applyCategory(category: SyncCategory, payload: unknown, replaceCompleted = false) {
    applyCategoryPayload(category, payload, replaceCompleted);
    this.onCategoryApplied?.(category);
  }

  private getAccount(): string {
    if (!this.config) return "";
    return `${this.config.url}|${this.config.username}`;
  }

  setConfig(config: WebDavConfig): void {
    this.config = {
      url: config.url,
      username: config.username,
      password: config.password,
    };
    localStorage.setItem("tongyun_webdav_url", config.url);
    localStorage.setItem("tongyun_webdav_user", config.username);
    if (config.password) localStorage.setItem("tongyun_webdav_pass", config.password);
    else localStorage.removeItem("tongyun_webdav_pass");
  }

  loadFromStorage(): void {
    const url = localStorage.getItem("tongyun_webdav_url");
    const username = localStorage.getItem("tongyun_webdav_user");
    const password = localStorage.getItem("tongyun_webdav_pass");
    if (url && username) {
      this.config = { url, username, password: password || undefined };
    }
  }

  isConfigured(): boolean {
    return !!(this.config?.url && this.config?.username);
  }

  async test(): Promise<boolean> {
    if (!this.config) return false;
    try {
      await ensureDir(this.config, REMOTE_DIR);
      await uploadFile(this.config, REMOTE_DIR + "tongyun_planner_test.txt", "ok");
      return true;
    } catch {
      return false;
    }
  }

  async statFile(
    filename: string,
  ): Promise<{ exists: boolean; etag: string | null; lastModified: string | null }> {
    if (!this.config) throw new Error("WebDAV not configured");
    return await statFile(this.config, filename);
  }

  async downloadWithMeta(filename: string): Promise<{
    exists: boolean;
    content: string;
    etag: string | null;
    lastModified: string | null;
  }> {
    if (!this.config) throw new Error("WebDAV not configured");
    return await downloadWithMeta(this.config, filename);
  }

  async uploadWithMeta(
    filename: string,
    content: string,
  ): Promise<{ exists: boolean; etag: string | null; lastModified: string | null }> {
    if (!this.config) throw new Error("WebDAV not configured");
    return await uploadWithMeta(this.config, filename, content);
  }

  /* ── Multi-file incremental push with conflict safety ── */

  /**
   * Push changed categories only with conflict detection.
   * @param data       Full local SyncData
   * @param dirtyOnly  If provided, only these categories are pushed.
   *                   If omitted, compares local manifest vs remote manifest.
   */
  async push(
    data: SyncData,
    dirtyOnly?: Set<SyncCategory>,
  ): Promise<{ conflicts: SyncConflict[] }> {
    if (!this.config) throw new Error("WebDAV not configured");

    // Ensure remote directory exists before uploading
    await ensureDir(this.config, REMOTE_DIR);

    const localManifest = getLocalManifest();
    let remoteManifest: SyncManifest | null = null;

    // Determine which categories need pushing
    let toPush: SyncCategory[];
    if (dirtyOnly && dirtyOnly.size > 0) {
      toPush = [...dirtyOnly];
      remoteManifest = await this.getRemoteManifest();
    } else {
      // Compare with remote manifest
      remoteManifest = await this.getRemoteManifest();
      if (remoteManifest) {
        toPush = ALL_SYNC_CATEGORIES.filter(
          (cat) => localManifest[cat].version > (remoteManifest![cat]?.version || 0),
        );
      } else {
        // No remote manifest — push everything (first sync or migration)
        toPush = [...ALL_SYNC_CATEGORIES];
      }
    }

    const mergedManifest: SyncManifest = { ...remoteManifest } as SyncManifest;
    for (const c of ALL_SYNC_CATEGORIES) {
      if (!mergedManifest[c]) {
        mergedManifest[c] = { version: 0 };
      }
    }

    const conflicts: SyncConflict[] = [];
    const account = this.getAccount();
    const now = new Date();
    let anyUploadedOrAligned = false;

    // For each category to push: statFile first; detect remote change
    for (const cat of toPush) {
      const fileName = SYNC_CATEGORY_FILES[cat];
      const remoteFilePath = REMOTE_DIR + fileName;
      const storedFp = getFingerprint(account, fileName);
      const meta = await statFile(this.config, remoteFilePath);
      const remoteVersion = remoteManifest?.[cat]?.version || 0;
      const currentFp = remoteFingerprint(meta, remoteVersion);

      let driftedPayload: unknown = null;
      if (isRemoteChanged(storedFp, currentFp, meta.exists)) {
        logger.warn(
          `[sync] fingerprint changed on ${cat}: storedFp=${storedFp}, currentFp=${currentFp}`,
        );
        let remoteContent = "";
        let remotePayload: unknown = null;
        let downloadedFp: string | null = null;
        try {
          const res = await downloadWithMeta(this.config, remoteFilePath);
          remoteContent = res.content;
          remotePayload = JSON.parse(remoteContent);
          downloadedFp = remoteFingerprint(res, remoteVersion);
        } catch (e) {
          logger.error(`[sync] download remote content failed for conflict backup:`, e);
        }

        let localPayload: unknown =
          cat === "config" ? data.customizationConfig : getCategoryPayload(data, cat);
        if (cat === "config") {
          localPayload = await prepareConfigForUpload(localPayload as CustomizationConfig, {
            secretSource: data.customizationConfig,
            remoteEnvelope:
              remotePayload && typeof remotePayload === "object"
                ? (remotePayload as { encryptedSecrets?: unknown }).encryptedSecrets
                : undefined,
          });
        }
        const drift =
          remotePayload == null
            ? { action: "conflict" as const }
            : reconcileFingerprintDrift(cat, localPayload, remotePayload);
        if (drift.action === "align") {
          // 正文相同，只认新的 ETag / Last-Modified，避免把同一份文件再传一遍。
          const fp = downloadedFp || currentFp;
          if (fp) setFingerprint(account, fileName, fp);
          continue;
        }
        if (drift.action === "upload") {
          // 只是某一边多了一篇日记。合并后继续上传，不挡用户。
          driftedPayload = drift.payload;
          if (cat !== "config") this.applyCategory(cat, drift.payload);
        } else {
          const backupPaths: string[] = [];
          if (remoteContent) {
            const rBackupName = conflictBackupFileName(now, cat, "remote");
            const rPath = await writeLocalBackup("conflicts", rBackupName, remoteContent);
            if (rPath) backupPaths.push(rPath);
          }
          const localContent = JSON.stringify(localPayload, null, 2);
          const lBackupName = conflictBackupFileName(now, cat, "local");
          const lPath = await writeLocalBackup("conflicts", lBackupName, localContent);
          if (lPath) backupPaths.push(lPath);

          conflicts.push({
            category: cat,
            fileName,
            remoteContent,
            remotePayload,
            remoteFingerprint: currentFp,
            remoteManifestVersion: remoteVersion,
            backupPaths,
          });
          // 同一篇正文冲突时不上传，避免互相覆盖。
          continue;
        }
      }

      if (currentFp === null && meta.exists) {
        logger.warn(`[sync] conflict detection is unavailable for ${cat} on this server`);
      }

      // Existing logic (empty-overwrite guard etc.)
      let payload = driftedPayload ?? getCategoryPayload(data, cat);
      let remotePayload: unknown = null;
      if (meta.exists) {
        try {
          const downloaded = await downloadWithMeta(this.config, remoteFilePath);
          remotePayload = JSON.parse(downloaded.content);
        } catch {
          remotePayload = null;
        }
      }

      const guard = protectAgainstEmptyOverwrite(
        cat,
        payload,
        remotePayload,
        dirtyOnly?.has(cat) ?? false,
      );
      if (guard.skip) {
        logger.warn(`[sync] skip empty overwrite for ${cat}`);
        if (remotePayload != null) {
          this.applyCategory(cat, remotePayload);
          if (cat === "config") {
            await importDecryptedSecrets(remotePayload, data.customizationConfig);
          }
          if (remoteVersion > 0) {
            localStorage.setItem("tongyun_cat_ver_" + cat, String(remoteVersion));
            localManifest[cat].version = remoteVersion;
            mergedManifest[cat] = { version: remoteVersion };
            anyUploadedOrAligned = true;
          }
        }
        continue;
      }

      if (guard.mergedLocal !== undefined) {
        payload = guard.mergedLocal;
        this.applyCategory(cat, payload);
      }
      if (cat === "config") {
        payload = await prepareConfigForUpload(payload as CustomizationConfig, {
          secretSource: data.customizationConfig,
          remoteEnvelope:
            remotePayload && typeof remotePayload === "object"
              ? (remotePayload as { encryptedSecrets?: unknown }).encryptedSecrets
              : undefined,
        });
      }

      const json = JSON.stringify(payload);
      const uploadRes = await uploadWithMeta(this.config, remoteFilePath, json);
      const localVersion = getLocalCategoryVersion(cat);
      const newFp = await fingerprintAfterUpload(
        this.config,
        remoteFilePath,
        uploadRes,
        localVersion,
      );
      setFingerprint(account, fileName, newFp);

      mergedManifest[cat] = { version: localVersion, size: json.length };
      anyUploadedOrAligned = true;
    }

    // Never write manifest entries for conflicted categories; only write if uploaded or aligned
    if (anyUploadedOrAligned) {
      await uploadFile(this.config, REMOTE_DIR + MANIFEST_FILE, JSON.stringify(mergedManifest));
    }

    return { conflicts };
  }

  /* ── Multi-file incremental pull ── */

  async pull(dirtyOnly?: Set<SyncCategory>): Promise<SyncData | null> {
    if (!this.config) throw new Error("WebDAV not configured");

    // Try new multi-file format first
    const remoteManifest = await this.getRemoteManifest();

    if (remoteManifest) {
      return this.pullMultiFile(remoteManifest, dirtyOnly);
    }

    // Fall back to legacy single-file format
    return this.pullLegacy(dirtyOnly);
  }

  private async pullMultiFile(
    remoteManifest: SyncManifest,
    dirtyOnly?: Set<SyncCategory>,
  ): Promise<SyncData | null> {
    if (!this.config) return null;
    const localData = getLocalSyncData();
    let anyUpdated = false;
    const account = this.getAccount();

    // 使用 PULL_CATEGORY_ORDER（completedTasks 优先），确保 tasks 去重时已完成列表已就位
    for (const cat of PULL_CATEGORY_ORDER) {
      const remoteVer = remoteManifest[cat]?.version || 0;
      if (remoteVer === 0) continue; // 远端不存在该分类文件

      const forceConfig = cat === "config" && peekForceConfigPull();
      // 跳过用户主动变更的脏分类，避免远端覆盖本地已清空/已完成的正确状态。
      // 打开「同步密钥」后的强制拉取只导入密文，不拿旧的远端公开配置盖掉本机。
      if (dirtyOnly?.has(cat) && !forceConfig) {
        logger.debug(`[sync] pull skip dirty category: ${cat}`);
        continue;
      }

      const fileName = SYNC_CATEGORY_FILES[cat];
      const remoteFilePath = REMOTE_DIR + fileName;

      // 本地版本号 >= 远端 → 本地不旧于远端，不拉取（双重防线：dirty 标记丢失后版本号仍能保护）
      const localVer = getLocalCategoryVersion(cat);
      if (!shouldPullCategory(localVer, remoteVer, forceConfig)) {
        logger.debug(
          `[sync] pull skip newer category: ${cat} (local ${localVer} >= remote ${remoteVer})`,
        );
        const storedFp = getFingerprint(account, fileName);
        if (!storedFp) {
          try {
            const meta = await statFile(this.config, remoteFilePath);
            const fp = remoteFingerprint(meta, remoteVer);
            if (fp) {
              setFingerprint(account, fileName, fp);
            }
          } catch (e) {
            logger.warn(`[sync] baseline stat failed for ${cat}:`, e);
          }
        }
        continue;
      }

      let downloaded: {
        exists: boolean;
        content: string;
        etag: string | null;
        lastModified: string | null;
      } | null;
      try {
        downloaded = await downloadWithMeta(this.config, remoteFilePath);
      } catch (e: any) {
        const msg = typeof e === "string" ? e : e?.message || "";
        if (msg.startsWith("E_NOT_FOUND")) continue;
        throw e;
      }
      if (!downloaded) continue;

      // The user may have edited while the network request was in flight.
      // Do not acknowledge or apply a snapshot that would overwrite that edit.
      if (!forceConfig && (dirtyOnly?.has(cat) || getLocalCategoryVersion(cat) !== localVer)) {
        continue;
      }
      const remotePayload = JSON.parse(downloaded.content);
      assertCategoryPayload(cat, remotePayload);
      const fp = remoteFingerprint(downloaded, remoteVer);
      const localPayload =
        cat === "config" ? localData.customizationConfig : getCategoryPayload(localData, cat);

      // Newer local config: import encrypted secrets only, leave public fields and the version stamp.
      if (
        forceConfig &&
        (localVer >= remoteVer || dirtyOnly?.has(cat) || getLocalCategoryVersion(cat) !== localVer)
      ) {
        await importDecryptedSecrets(remotePayload, getLocalSyncData().customizationConfig);
        this.onCategoryApplied?.("config");
        clearForceConfigPull();
        if (fp) setFingerprint(account, fileName, fp);
        anyUpdated = true;
        continue;
      }

      // A newer task snapshot carries removals (including the last item). The dirty/version checks above
      // protect pending local edits before accepting that snapshot.
      const merged =
        cat === "completedTasks" ||
        (cat === "tasks" && localVer > 0)
          ? remotePayload
          : mergeRemoteIntoLocal(
              cat,
              remotePayload,
              cat === "tasks" && Array.isArray(localPayload)
                ? localPayload.filter((task) => !isSampleTasksOnly([task]))
                : localPayload,
            );
      this.applyCategory(cat, merged, cat === "completedTasks");
      if (cat === "config") {
        await importDecryptedSecrets(remotePayload, localPayload);
        if (forceConfig) clearForceConfigPull();
      }
      localStorage.setItem(
        "tongyun_cat_ver_" + cat,
        String(categoryVersionAfterPull(localVer, remoteVer, forceConfig)),
      );
      if (fp) setFingerprint(account, fileName, fp);
      anyUpdated = true;
    }

    if (anyUpdated) {
      reconcileTasksAndCompleted();
      return getLocalSyncData();
    }

    return localData;
  }

  /** Legacy: read the old single tongyun_planner_backup.json and apply it locally. */
  private async pullLegacy(dirtyOnly?: Set<SyncCategory>): Promise<SyncData | null> {
    if (!this.config) return null;
    const json =
      (await tryDownload(this.config, LEGACY_BACKUP_FILE)) ||
      (await tryDownload(this.config, REMOTE_DIR + LEGACY_BACKUP_FILE));
    if (!json) return null;
    const data = normalizeSyncData(JSON.parse(json));
    if (!data) return null;

    const localData = getLocalSyncData();
    let anyUpdated = false;
    for (const cat of PULL_CATEGORY_ORDER) {
      if (dirtyOnly?.has(cat)) continue;
      const remotePayload =
        cat === "config" ? data.customizationConfig : getCategoryPayload(data, cat);
      const localPayload =
        cat === "config" ? localData.customizationConfig : getCategoryPayload(localData, cat);
      const merged = mergeRemoteIntoLocal(cat, remotePayload, localPayload);
      this.applyCategory(cat, merged);
      if (cat === "config") {
        await importDecryptedSecrets(remotePayload, localPayload);
      }
      anyUpdated = true;
    }
    if (anyUpdated) {
      reconcileTasksAndCompleted();
    }
    return getLocalSyncData();
  }

  /* ── Conflict resolution methods ── */

  /**
   * 上传单项分类（用户选择保留本机版本时使用）：
   * 上传并存储指纹，合并 remoteManifest 写入该分类版本号。
   */
  async uploadCategory(cat: SyncCategory, payload: unknown): Promise<void> {
    if (!this.config) throw new Error("WebDAV not configured");
    await ensureDir(this.config, REMOTE_DIR);

    if (cat === "config") {
      const remoteEnvelope = await readRemoteSecretEnvelope(this.config);
      payload = await prepareConfigForUpload(payload as CustomizationConfig, {
        secretSource: payload as CustomizationConfig,
        remoteEnvelope,
      });
    }

    const fileName = SYNC_CATEGORY_FILES[cat];
    const remoteFilePath = REMOTE_DIR + fileName;
    const json = JSON.stringify(payload);

    const uploadRes = await uploadWithMeta(this.config, remoteFilePath, json);
    const localVersion = getLocalCategoryVersion(cat) || bumpCategoryVersion(cat);
    const newFp = await fingerprintAfterUpload(
      this.config,
      remoteFilePath,
      uploadRes,
      localVersion,
    );
    const account = this.getAccount();
    setFingerprint(account, fileName, newFp);

    const remoteManifest = await this.getRemoteManifest();
    const mergedManifest: SyncManifest = { ...remoteManifest } as SyncManifest;
    for (const c of ALL_SYNC_CATEGORIES) {
      if (!mergedManifest[c]) mergedManifest[c] = { version: 0 };
    }
    mergedManifest[cat] = { version: localVersion, size: json.length };
    await uploadFile(this.config, REMOTE_DIR + MANIFEST_FILE, JSON.stringify(mergedManifest));
  }

  /**
   * 接受云端版本（用户选择保留云端版本时使用）：
   * 解析 remoteContent，完整替换该分类，写入分类版本号与指纹，并重新对齐 tasks 与 completed。
   */
  async acceptRemote(conflict: SyncConflict): Promise<void> {
    let remotePayload = conflict.remotePayload;
    if (!remotePayload && conflict.remoteContent) {
      try {
        remotePayload = JSON.parse(conflict.remoteContent);
      } catch {
        remotePayload = null;
      }
    }

    if (remotePayload == null && !conflict.remoteContent) {
      throw new Error("云端数据尚未成功读取，已保留本机数据，请重新同步。");
    }
    assertCategoryPayload(conflict.category, remotePayload);

    const localData = getLocalSyncData();
    const localConfig = conflict.category === "config" ? localData.customizationConfig : null;
    const payload =
      conflict.category === "config"
        ? mergeRemoteIntoLocal("config", remotePayload, localConfig)
        : conflict.category === "journal"
          ? mergeRemoteIntoLocal("journal", remotePayload, localData.journal)
          : remotePayload;
    this.applyCategory(conflict.category, payload, conflict.category === "completedTasks");
    if (conflict.category === "journal") {
      // 云端没有的本地日记留在合并结果里，并写回云端，避免下次再被整本对账删掉。
      bumpCategoryVersion("journal");
      await this.uploadCategory("journal", payload);
    }
    if (conflict.category === "config") {
      await importDecryptedSecrets(remotePayload, localConfig);
    }

    if (conflict.category === "tasks" && this.config) {
      try {
        const compRes = await downloadWithMeta(
          this.config,
          REMOTE_DIR + SYNC_CATEGORY_FILES.completedTasks,
        );
        if (compRes?.content) {
          const compData = JSON.parse(compRes.content);
          if (Array.isArray(compData)) {
            this.applyCategory("completedTasks", compData);
          }
        }
      } catch {
        // remote completedTasks might not exist or network glitch
      }
    }

    if (conflict.category !== "journal" && conflict.remoteManifestVersion > 0) {
      localStorage.setItem(
        "tongyun_cat_ver_" + conflict.category,
        String(conflict.remoteManifestVersion),
      );
    }

    if (conflict.category !== "journal" && conflict.remoteFingerprint) {
      const account = this.getAccount();
      setFingerprint(account, conflict.fileName, conflict.remoteFingerprint);
    }

    reconcileTasksAndCompleted();
  }

  /* ── Manifest helpers ── */

  async getRemoteManifest(): Promise<SyncManifest | null> {
    if (!this.config) return null;
    const json = await tryDownload(this.config, REMOTE_DIR + MANIFEST_FILE);
    if (!json) return null;
    try {
      return JSON.parse(json) as SyncManifest;
    } catch {
      return null;
    }
  }

  async getRemoteVersion(): Promise<number | null> {
    // Check new manifest first
    const manifest = await this.getRemoteManifest();
    if (manifest) {
      // Return max version across all categories
      return Math.max(...ALL_SYNC_CATEGORIES.map((cat) => manifest[cat]?.version || 0));
    }
    // Legacy fallback
    if (!this.config) return null;
    try {
      const text = await downloadFile(this.config, "tongyun_planner_version.txt");
      return parseInt(text.trim(), 10);
    } catch {
      return null;
    }
  }
}
