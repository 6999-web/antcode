import {
  createSignal,
  createEffect,
  createMemo,
  Show,
  onCleanup,
  For,
} from "solid-js";
import { Portal } from "solid-js/web";
import * as Diff from "diff";
import type { FileDiff, FileNode } from "../sdk/client";
import { useSDK } from "../context/sdk";
import { useEvents } from "../context/events";
import { useLayout } from "../context/layout";
import { useBasePath } from "../context/base-path";
import { useFile } from "../context/file";

import { FileTree } from "./file-tree";
import { FileViewer } from "./file-viewer";
import { ContentDiff } from "./diff/content-diff";
import { Tabs } from "./ui/tabs";
import { Spinner } from "./ui/spinner";
import { ArchiveRestore, ChevronRight, Download, ExternalLink, Eye, EyeOff, FileCode, FilePlus, FolderPlus, Pencil, RefreshCw, Trash2, Upload, X } from "lucide-solid";
import { cleanupWorkspacePaths, deleteWorkspacePath, documentViewerUrl, extractWorkspaceArchive, isArchiveName, isDocumentPreviewPath, mkdir, previewWorkspaceCleanup, renameWorkspacePath, uploadWorkspaceFile, workspaceDownloadUrl, writeFile, type WorkspaceCleanupItem } from "../utils/extended-api";

// Helper to create unified diff patch string
function createPatch(filename: string, before: string, after: string): string {
  // Use diff library's createTwoFilesPatch if available (runtime)
  const diffLib = Diff as unknown as {
    createTwoFilesPatch?: (
      oldFileName: string,
      newFileName: string,
      oldStr: string,
      newStr: string,
    ) => string;
  };
  if (diffLib.createTwoFilesPatch) {
    return diffLib.createTwoFilesPatch(filename, filename, before, after);
  }
  // Fallback: return empty patch (shouldn't happen)
  return "";
}

interface ReviewPanelProps {
  sessionId: string;
}

export function ReviewPanel(props: ReviewPanelProps) {
  const { client, directory, url } = useSDK();
  const events = useEvents();
  const layout = useLayout();
  const basePath = useBasePath();
  const file = useFile();

  const [diffs, setDiffs] = createSignal<FileDiff[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [tab, setTab] = createSignal<"changes" | "all">("all");
  const [uploadStatus, setUploadStatus] = createSignal<string | null>(null);
  const [uploading, setUploading] = createSignal(false);
  const [showHiddenFiles, setShowHiddenFiles] = createSignal(false);
  const [cleanupOpen, setCleanupOpen] = createSignal(false);
  const [cleanupLoading, setCleanupLoading] = createSignal(false);
  const [cleanupItems, setCleanupItems] = createSignal<WorkspaceCleanupItem[]>([]);
  const [cleanupSelected, setCleanupSelected] = createSignal<Record<string, boolean>>({});
  const [dirtyTabs, setDirtyTabs] = createSignal<Record<string, boolean>>({});
  const [contextMenu, setContextMenu] = createSignal<{
    node?: FileNode;
    directoryPath: string;
    x: number;
    y: number;
  } | null>(null);
  const [nameDialog, setNameDialog] = createSignal<{
    title: string;
    label: string;
    initial: string;
    confirmText: string;
    resolve: (value: string | null) => void;
  } | null>(null);
  const [nameDialogValue, setNameDialogValue] = createSignal("");
  const [confirmDialog, setConfirmDialog] = createSignal<{
    title: string;
    message: string;
    confirmText: string;
    critical?: boolean;
    resolve: (value: boolean) => void;
  } | null>(null);
  let uploadInputRef: HTMLInputElement | undefined;
  let uploadTargetDir = "";
  let uploadStatusTimer: number | undefined;

  // Track the latest request to prevent race conditions
  let version = 0;

  function setTransientUploadStatus(message: string | null) {
    if (uploadStatusTimer) window.clearTimeout(uploadStatusTimer);
    setUploadStatus(message);
    if (!message) return;
    uploadStatusTimer = window.setTimeout(() => setUploadStatus(null), 2500);
  }

  async function loadDiffs() {
    const current = ++version;
    setLoading(true);
    try {
      const res = await client.session.diff({ sessionID: props.sessionId, directory });
      // Only update state if this is still the latest request
      if (current !== version) return;
      if (res.data) {
        setDiffs(res.data);
        // Auto-select first file if none selected or selection no longer exists
        const files = res.data.map((d) => d.file);
        const sel = selected();
        if (!sel || !files.includes(sel)) {
          setSelected(res.data.length > 0 ? res.data[0].file : null);
        }
      } else {
        setDiffs([]);
      }
    } catch (e) {
      if (current !== version) return;
      setDiffs([]);
    } finally {
      if (current === version) setLoading(false);
    }
  }

  function joinWorkspacePath(relativePath?: string) {
    const trimmed = (relativePath || "").trim().replace(/^\/+/, "");
    const root = directory || "";
    if (!trimmed) return root;
    return `${root.replace(/\/+$/, "")}/${trimmed}`;
  }

  function normalizeRelativePath(relativePath?: string) {
    return (relativePath || "").trim().replace(/^\/+|\/+$/g, "");
  }

  function parentRelativePath(relativePath?: string) {
    const normalized = normalizeRelativePath(relativePath);
    if (!normalized) return "";
    const idx = normalized.lastIndexOf("/");
    return idx === -1 ? "" : normalized.slice(0, idx);
  }

  async function refreshTree(relativePath?: string, options?: { expand?: boolean; treatAsDirectory?: boolean }) {
    const normalized = normalizeRelativePath(relativePath);
    const targetDir =
      options?.treatAsDirectory || !normalized ? normalized : parentRelativePath(normalized);
    await file.tree.refresh(targetDir);

    if (options?.expand && targetDir) {
      file.tree.expand(targetDir);
      await file.tree.refresh(targetDir);
    }
  }

  async function uploadFiles(targetRelativeDir: string, files: File[]) {
    if (!files.length) return;
    setUploading(true);
    setTransientUploadStatus(`正在上传 ${files.length} 个文件...`);
    const targetDirectory = joinWorkspacePath(targetRelativeDir);
    let success = 0;
    for (const uploadFile of files) {
      const saved = await uploadWorkspaceFile(url, targetDirectory, uploadFile);
      if (saved) {
        success += 1;
        const relativePath = normalizeRelativePath(
          normalizeRelativePath(targetRelativeDir)
            ? `${normalizeRelativePath(targetRelativeDir)}/${saved.filename}`
            : saved.filename,
        );
        file.tree.upsert(normalizeRelativePath(targetRelativeDir), {
          name: saved.filename,
          path: relativePath,
          absolute: saved.path,
          type: "file",
          ignored: false,
        });
      }
    }
    void refreshTree(targetRelativeDir, { expand: true, treatAsDirectory: true });
    setUploading(false);
    if (success === files.length) {
      setTransientUploadStatus(`已上传 ${success} 个文件`);
    } else {
      setTransientUploadStatus(`上传完成，成功 ${success}/${files.length}`);
    }
  }

  function triggerUpload(relativeDir = "") {
    uploadTargetDir = relativeDir;
    uploadInputRef?.click();
  }

  function downloadNode(node: FileNode) {
    window.location.href = workspaceDownloadUrl(basePath.prefix, joinWorkspacePath(node.path));
  }

  async function extractArchive(node: FileNode) {
    setTransientUploadStatus(`正在解压 ${node.name}...`);
    const ok = await extractWorkspaceArchive(url, joinWorkspacePath(node.path));
    await refreshTree(node.path);
    if (ok) {
      setTransientUploadStatus(`已解压 ${node.name}`);
    } else {
      setTransientUploadStatus(`解压失败：${node.name}`);
    }
  }

  function askName(input: { title: string; label: string; initial: string; confirmText?: string }) {
    const previous = nameDialog();
    if (previous) previous.resolve(null);
    setNameDialogValue(input.initial);
    return new Promise<string | null>((resolve) => {
      setNameDialog({
        title: input.title,
        label: input.label,
        initial: input.initial,
        confirmText: input.confirmText || "确定",
        resolve,
      });
    });
  }

  function closeNameDialog(value: string | null) {
    const current = nameDialog();
    if (!current) return;
    setNameDialog(null);
    current.resolve(value);
  }

  function submitNameDialog() {
    const next = nameDialogValue().trim();
    if (!next) return;
    closeNameDialog(next);
  }

  function askConfirm(input: { title: string; message: string; confirmText?: string; critical?: boolean }) {
    const previous = confirmDialog();
    if (previous) previous.resolve(false);
    return new Promise<boolean>((resolve) => {
      setConfirmDialog({
        title: input.title,
        message: input.message,
        confirmText: input.confirmText || "确定",
        critical: input.critical,
        resolve,
      });
    });
  }

  function closeConfirmDialog(value: boolean) {
    const current = confirmDialog();
    if (!current) return;
    setConfirmDialog(null);
    current.resolve(value);
  }

  async function renameNode(node: FileNode) {
    const nextName = await askName({
      title: "重命名",
      label: "新的名称",
      initial: node.name,
      confirmText: "重命名",
    });
    if (!nextName || nextName === node.name) return;
    setTransientUploadStatus(`正在重命名 ${node.name}...`);
    const ok = await renameWorkspacePath(url, joinWorkspacePath(node.path), nextName);
    if (ok) {
      const nextPath = file.tree.rename(node.path, nextName);
      void refreshTree(nextPath || parentRelativePath(node.path));
      setTransientUploadStatus(`已重命名为 ${nextName}`);
      if (activeTab() === node.path) {
        setTabDirty(node.path, false);
        layout.tabs.close(node.path);
      }
    } else {
      await refreshTree(node.path);
      setTransientUploadStatus(`重命名失败：${node.name}`);
    }
  }

  async function deleteNode(node: FileNode) {
    const confirmed = await askConfirm({
      title: node.type === "directory" ? "删除文件夹" : "删除文件",
      message: node.type === "directory"
        ? `确认删除“${node.name}”及其所有内容吗？此操作无法撤销。`
        : `确认删除“${node.name}”吗？此操作无法撤销。`,
      confirmText: "删除",
      critical: true,
    });
    if (!confirmed) return;
    setTransientUploadStatus(`正在删除 ${node.name}...`);
    const ok = await deleteWorkspacePath(url, joinWorkspacePath(node.path));
    if (ok) {
      file.tree.remove(node.path);
      void refreshTree(parentRelativePath(node.path), { treatAsDirectory: true });
      setTransientUploadStatus(`已删除 ${node.name}`);
      if (activeTab() === node.path) {
        setTabDirty(node.path, false);
        layout.tabs.close(node.path);
      }
    } else {
      await refreshTree(node.path);
      setTransientUploadStatus(`删除失败：${node.name}`);
    }
  }

  async function createFolder(targetRelativeDir: string) {
    const folderName = await askName({
      title: "新建文件夹",
      label: "文件夹名称",
      initial: "新建文件夹",
      confirmText: "创建",
    });
    if (!folderName) return;
    const targetDirectory = joinWorkspacePath(targetRelativeDir);
    const nextPath = `${targetDirectory.replace(/\/+$/, "")}/${folderName}`;
    setTransientUploadStatus(`正在创建文件夹 ${folderName}...`);
    const ok = await mkdir(url, nextPath);
    if (ok) {
      const relativePath = normalizeRelativePath(targetRelativeDir)
        ? `${normalizeRelativePath(targetRelativeDir)}/${folderName}`
        : folderName;
      file.tree.upsert(normalizeRelativePath(targetRelativeDir), {
        name: folderName,
        path: relativePath,
        absolute: nextPath,
        type: "directory",
        ignored: false,
      });
      file.tree.expand(normalizeRelativePath(targetRelativeDir));
      void refreshTree(targetRelativeDir, { expand: true, treatAsDirectory: true });
      setTransientUploadStatus(`已创建文件夹 ${folderName}`);
    } else {
      await refreshTree(targetRelativeDir, { expand: true, treatAsDirectory: true });
      setTransientUploadStatus(`创建文件夹失败：${folderName}`);
    }
  }

  async function createFile(targetRelativeDir: string) {
    const fileName = await askName({
      title: "新建文件",
      label: "文件名称",
      initial: "untitled.txt",
      confirmText: "创建",
    });
    if (!fileName) return;
    const targetDirectory = joinWorkspacePath(targetRelativeDir);
    const nextPath = `${targetDirectory.replace(/\/+$/, "")}/${fileName}`;
    setTransientUploadStatus(`正在创建文件 ${fileName}...`);
    const ok = await writeFile(url, nextPath, "");
    if (ok) {
      const relativePath = normalizeRelativePath(targetRelativeDir)
        ? `${normalizeRelativePath(targetRelativeDir)}/${fileName}`
        : fileName;
      file.tree.upsert(normalizeRelativePath(targetRelativeDir), {
        name: fileName,
        path: relativePath,
        absolute: nextPath,
        type: "file",
        ignored: false,
      });
      file.tree.expand(normalizeRelativePath(targetRelativeDir));
      void refreshTree(targetRelativeDir, { expand: true, treatAsDirectory: true });
      layout.tabs.open(relativePath);
      setTransientUploadStatus(`已创建文件 ${fileName}`);
    } else {
      await refreshTree(targetRelativeDir, { expand: true, treatAsDirectory: true });
      setTransientUploadStatus(`创建文件失败：${fileName}`);
    }
  }

  function collapseTree(relativeDir = "") {
    const collapseChildren = (dir: string) => {
      for (const node of file.tree.children(dir)) {
        if (node.type !== "directory") continue;
        collapseChildren(node.path);
        file.tree.collapse(node.path);
      }
    };
    collapseChildren(relativeDir);
    file.tree.collapse(relativeDir);
  }

  async function openCleanupDialog() {
    if (!directory) {
      setTransientUploadStatus("当前没有工作区目录");
      return;
    }
    setCleanupOpen(true);
    setCleanupLoading(true);
    const items = await previewWorkspaceCleanup(url, directory);
    setCleanupItems(items);
    const selected: Record<string, boolean> = {};
    for (const item of items) selected[item.path] = item.selectedByDefault;
    setCleanupSelected(selected);
    setCleanupLoading(false);
  }

  function selectedCleanupItems() {
    return cleanupItems().filter((item) => cleanupSelected()[item.path]);
  }

  function selectedCleanupSize() {
    return selectedCleanupItems().reduce((sum, item) => sum + item.bytes, 0);
  }

  function formatCleanupBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB"];
    let value = bytes / 1024;
    for (let i = 0; i < units.length; i++) {
      if (value < 1024 || i === units.length - 1) return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
      value /= 1024;
    }
    return `${bytes} B`;
  }

  async function runWorkspaceCleanup() {
    if (!directory) return;
    const selected = selectedCleanupItems();
    if (selected.length === 0) {
      setCleanupOpen(false);
      return;
    }
    setCleanupLoading(true);
    const ok = await cleanupWorkspacePaths(url, directory, selected.map((item) => item.path));
    setCleanupLoading(false);
    setCleanupOpen(false);
    if (ok) {
      setTransientUploadStatus(`已清理 ${formatCleanupBytes(selected.reduce((sum, item) => sum + item.bytes, 0))}`);
      void refreshTree("", { treatAsDirectory: true });
    } else {
      setTransientUploadStatus("清理失败，请稍后重试");
    }
  }

  function fallbackCopyText(text: string) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      document.body.removeChild(textarea);
    }
  }

  async function copyPath(path: string) {
    const text = joinWorkspacePath(path);
    let ok = false;
    if (navigator.clipboard?.writeText) {
      ok = await navigator.clipboard.writeText(text).then(() => true, () => false);
    }
    if (!ok) ok = fallbackCopyText(text);
    setTransientUploadStatus(ok ? `已复制路径：${text}` : "复制失败：浏览器阻止了剪贴板权限");
  }

  function closeContextMenu() {
    setContextMenu(null);
  }

  function setTabDirty(path: string, dirty: boolean) {
    setDirtyTabs((current) => {
      if (!!current[path] === dirty) return current;
      const next = { ...current };
      if (dirty) {
        next[path] = true;
      } else {
        delete next[path];
      }
      return next;
    });
  }

  async function closeFileTab(path: string) {
    if (dirtyTabs()[path]) {
      const confirmed = await askConfirm({
        title: "关闭文件",
        message: "当前文件有未保存修改，确认关闭并放弃这些修改吗？",
        confirmText: "关闭",
        critical: true,
      });
      if (!confirmed) return;
    }
    setTabDirty(path, false);
    layout.tabs.close(path);
  }

  function openContextMenu(input: { node?: FileNode; directoryPath: string; x: number; y: number }) {
    const width = 190;
    const height = input.node?.type === "directory" || !input.node ? 260 : isArchiveName(input.node.name) ? 230 : 200;
    const maxX = Math.max(8, window.innerWidth - width - 8);
    const maxY = Math.max(8, window.innerHeight - height - 8);
    setContextMenu({
      ...input,
      x: Math.min(input.x, maxX),
      y: Math.min(input.y, maxY),
    });
  }

  // Load diffs when session changes
  createEffect(() => {
    const id = props.sessionId;
    if (id) {
      // Reset selection when session changes
      setSelected(null);
      loadDiffs();
    } else {
      setDiffs([]);
      setSelected(null);
    }
  });

  // Subscribe to diff events for real-time updates
  createEffect(() => {
    const id = props.sessionId;
    if (!id) return;

    const unsub = events.subscribe((event) => {
      if (event.type === "session.diff") {
        const eventProps = event.properties as {
          sessionID?: string;
          diff?: FileDiff[];
        };
        if (eventProps.sessionID === id && eventProps.diff) {
          setDiffs(eventProps.diff);
          // Auto-select first file if none selected or selection no longer exists
          const files = eventProps.diff.map((d) => d.file);
          const sel = selected();
          if (!sel || !files.includes(sel)) {
            setSelected(
              eventProps.diff.length > 0 ? eventProps.diff[0].file : null,
            );
          }
        }
      }
      // Reload on session status idle to catch completed changes
      if (event.type === "session.status") {
        const eventProps = event.properties as {
          sessionID?: string;
          status?: { type: string };
        };
        if (eventProps.sessionID === id && eventProps.status?.type === "idle") {
          loadDiffs();
        }
      }
      if (event.type === "vcs.branch.updated") {
        loadDiffs();
      }
    });

    onCleanup(unsub);
  });

  const selectedDiff = createMemo(() => {
    const file = selected();
    if (!file) return null;
    return diffs().find((d) => d.file === file) ?? null;
  });

  const patch = createMemo(() => {
    const diff = selectedDiff();
    if (!diff) return "";
    return createPatch(diff.file, diff.before, diff.after);
  });

  const lang = createMemo(() => {
    const file = selected();
    if (!file) return undefined;
    const ext = file.split(".").pop()?.toLowerCase();
    switch (ext) {
      case "ts":
      case "tsx":
        return "typescript";
      case "js":
      case "jsx":
        return "javascript";
      case "py":
        return "python";
      case "go":
        return "go";
      case "rs":
        return "rust";
      case "md":
        return "markdown";
      case "json":
        return "json";
      case "css":
        return "css";
      case "html":
        return "html";
      case "yaml":
      case "yml":
        return "yaml";
      default:
        return undefined;
    }
  });

  const count = createMemo(() => diffs().length);

  // List of changed file paths for filtering
  const diffFiles = createMemo(() => diffs().map((d) => d.file));

  // Build kinds map for highlighting (mix = modified)
  const kinds = createMemo(() => {
    const map = new Map<string, "add" | "del" | "mix">();
    for (const d of diffs()) {
      // Use status field if available, fallback to before/after inference
      if (d.status === "added") {
        map.set(d.file, "add");
      } else if (d.status === "deleted") {
        map.set(d.file, "del");
      } else {
        map.set(d.file, "mix");
      }
    }
    return map;
  });

  function handleFileClick(node: FileNode) {
    openFileNode(node);
  }

  function openFileNode(node: FileNode) {
    if (node.type === "directory") return;
    if (isDocumentPreviewPath(node.path)) {
      const href = documentViewerUrl(basePath.prefix, directory, node.path);
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }
    layout.tabs.open(node.path);
  }

  function handleDiffClick(path: string) {
    setSelected(path);
    // Switch back to Review tab when clicking a changed file
    layout.tabs.setActive(null);
  }

  const fileTabs = () => layout.tabs.all();
  const activeTab = () => layout.tabs.active();

  createEffect(() => {
    const handler = () => closeContextMenu();
    const keyHandler = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeContextMenu();
    };
    window.addEventListener("click", handler);
    window.addEventListener("contextmenu", handler);
    window.addEventListener("keydown", keyHandler);
    onCleanup(() => {
      window.removeEventListener("click", handler);
      window.removeEventListener("contextmenu", handler);
      window.removeEventListener("keydown", keyHandler);
      if (uploadStatusTimer) window.clearTimeout(uploadStatusTimer);
    });
  });

  onCleanup(() => {
    nameDialog()?.resolve(null);
    confirmDialog()?.resolve(false);
  });

  return (
    <div class="vscode-explorer w-full h-full flex flex-col overflow-hidden">
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        class="hidden"
        onChange={(event) => {
          const files = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
          event.currentTarget.value = "";
          void uploadFiles(uploadTargetDir, files);
        }}
      />
      {/* Tab Bar - Explorer + File Tabs */}
      <div
        class="vscode-tabs flex items-center overflow-x-auto shrink-0"
      >
        <button
          type="button"
          onClick={() => layout.tabs.setActive(null)}
          class="flex items-center gap-1.5 px-3 py-2 text-xs shrink-0 border-b-2 transition-colors"
          style={{
            "border-color":
              activeTab() === null ? "var(--interactive-base)" : "transparent",
            color:
              activeTab() === null ? "var(--text-strong)" : "var(--text-weak)",
            background:
                activeTab() === null ? "var(--vscode-explorer-active)" : "transparent",
          }}
        >
          <FileCode class="w-3.5 h-3.5" />
          <span>代码目录</span>
          <Show when={count() > 0}>
            <span
              class="px-1.5 py-0.5 rounded-full text-[10px] font-medium"
              style={{
                background: "var(--interactive-base)",
                color: "var(--text-on-interactive)",
              }}
            >
              {count()}
            </span>
          </Show>
        </button>

        {/* File Tabs */}
        <For each={fileTabs()}>
          {(fileTab) => (
            <div
              role="tab"
              tabIndex={0}
              onClick={() => layout.tabs.setActive(fileTab.path)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  layout.tabs.setActive(fileTab.path);
                }
              }}
              class="group flex items-center gap-1 px-2 py-2 text-xs shrink-0 border-b-2 transition-colors cursor-pointer vscode-tab"
              style={{
                "border-color":
                  activeTab() === fileTab.path
                    ? "var(--interactive-base)"
                    : "transparent",
                color:
                  activeTab() === fileTab.path
                    ? "var(--text-strong)"
                    : "var(--text-weak)",
                background:
                  activeTab() === fileTab.path
                    ? "var(--vscode-explorer-active)"
                    : "transparent",
              }}
            >
              <span class="max-w-[100px] truncate">{fileTab.name}</span>
              <Show when={dirtyTabs()[fileTab.path]}>
                <span
                  class="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ background: "var(--interactive-base)" }}
                  title="未保存"
                />
              </Show>
              <button
                type="button"
                aria-label="Close tab"
                onClick={(e) => {
                  e.stopPropagation();
                  closeFileTab(fileTab.path);
                }}
                class="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 opacity-50 group-hover:opacity-100"
              >
                <X class="w-3 h-3" />
              </button>
            </div>
          )}
        </For>
      </div>

      {/* Content: Either Review tab or File Viewer */}
      <Show
        when={activeTab() !== null}
        fallback={
          /* Review Tab Content */
          <>
            <div
              class="vscode-explorer-heading flex items-center justify-between px-3 py-2 shrink-0"
            >
              <div class="flex flex-col">
                <span class="text-xs font-medium" style={{ color: "var(--text-strong)" }}>
                  项目文件
                </span>
                <span class="text-[11px]" style={{ color: "var(--text-weak)" }}>
                  查看当前容器目录
                </span>
              </div>
              <div class="flex items-center gap-1">
                <button
                  onClick={() => layout.review.close()}
                  class="p-1.5 rounded-md hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: "var(--icon-weak)" }}
                  title="收起代码目录"
                >
                  <ChevronRight class="w-4 h-4" />
                </button>
              </div>
            </div>

            <Tabs
              variant="pill"
              value={tab()}
              onChange={(value) => {
                setTab(value as "changes" | "all");
                // Clear selection when switching to changes tab if selected file has no changes
                if (value === "changes") {
                  const sel = selected();
                  if (sel && !diffFiles().includes(sel)) {
                    setSelected(null);
                  }
                }
              }}
              class="flex flex-col flex-1 min-h-0"
            >
              <div
                class="vscode-explorer-section px-3 py-2"
              >
                <Tabs.List class="grid grid-cols-2 gap-2">
                  <Tabs.Trigger
                    value="changes"
                    class="flex-1"
                    classes={{ button: "w-full text-xs py-1.5 rounded-md" }}
                  >
                    {count()} 更改
                  </Tabs.Trigger>
                  <Tabs.Trigger
                    value="all"
                    class="flex-1"
                    classes={{ button: "w-full text-xs py-1.5 rounded-md" }}
                  >
                    所有文件
                  </Tabs.Trigger>
                </Tabs.List>
              </div>

              {/* Changed Files Tab */}
              <Tabs.Content
                value="changes"
                class="flex-1 flex flex-col min-h-0 overflow-hidden"
              >
                {/* File List */}
                <div
                  class="shrink-0 max-h-40 overflow-auto"
                  style={{ "border-bottom": "1px solid var(--border-base)" }}
                >
                  <Show when={loading() && diffs().length === 0}>
                    <div class="flex items-center justify-center gap-2 p-4">
                      <Spinner class="w-4 h-4" />
                      <span
                        class="text-xs"
                        style={{ color: "var(--text-weak)" }}
                      >
                        正在加载变更...
                      </span>
                    </div>
                  </Show>
                  <Show when={!loading() || diffs().length > 0}>
                    <Show
                      when={count() > 0}
                      fallback={
                        <div
                          class="p-4 text-center text-xs"
                          style={{ color: "var(--text-weak)" }}
                        >
                          <span>当前会话暂无文件变更</span>
                        </div>
                      }
                    >
                      <div class="p-2">
                        <FileTree
                          path=""
                          allowed={diffFiles()}
                          kinds={kinds()}
                          active={selected() ?? undefined}
                          showHidden={true}
                          onFileClick={(node) => handleDiffClick(node.path)}
                        />
                      </div>
                    </Show>
                  </Show>
                </div>

                {/* Diff View */}
                <div class="flex-1 overflow-auto min-h-0">
                  <Show
                    when={selectedDiff()}
                    fallback={
                      <div class="flex flex-col items-center justify-center h-full text-center px-4">
                        <FileCode
                          class="w-8 h-8 mb-2"
                          style={{ color: "var(--icon-weak)", opacity: 0.3 }}
                        />
                        <span
                          class="text-xs"
                          style={{ color: "var(--text-weak)" }}
                        >
                          {count() > 0
                            ? "选择文件查看变更"
                            : "当前会话暂无文件变更"}
                        </span>
                      </div>
                    }
                  >
                    {(diff) => (
                      <div class="p-2">
                        <div
                          class="rounded overflow-hidden"
                          style={{ border: "1px solid var(--border-base)" }}
                        >
                          <div
                            class="px-3 py-1.5 text-xs truncate"
                            style={{
                              background: "var(--surface-inset)",
                              color: "var(--text-base)",
                            }}
                          >
                            {diff().file}
                          </div>
                          <div class="overflow-x-auto">
                            <ContentDiff diff={patch()} lang={lang()} />
                          </div>
                        </div>
                      </div>
                    )}
                  </Show>
                </div>
              </Tabs.Content>

              {/* All Files Tab */}
              <Tabs.Content value="all" class="flex-1 overflow-auto min-h-0">
                <div
                  class="h-full flex flex-col"
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openContextMenu({
                      directoryPath: "",
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                  onDragOver={(event) => {
                    if (!event.dataTransfer?.files?.length) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                  }}
                  onDrop={(event) => {
                    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
                    if (!files.length) return;
                    event.preventDefault();
                    void uploadFiles("", files);
                  }}
                >
                  <div class="vscode-explorer-section flex items-center justify-between gap-2 shrink-0 px-3 py-2">
                    <div class="min-w-0 flex-1">
                      <Show when={uploadStatus()}>
                        <div class="text-[11px] leading-4 truncate" style={{ color: "var(--text-weak)" }}>
                          {uploadStatus()}
                        </div>
                      </Show>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => { void createFile(""); }}
                        class="inline-flex items-center justify-center rounded-md p-1.5 transition-colors"
                        style={{
                          background: "var(--surface-inset)",
                          color: "var(--text-base)",
                          border: "1px solid var(--border-base)",
                        }}
                        title="新建文件"
                        aria-label="新建文件"
                      >
                        <FilePlus class="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => { void createFolder(""); }}
                        class="inline-flex items-center justify-center rounded-md p-1.5 transition-colors"
                        style={{
                          background: "var(--surface-inset)",
                          color: "var(--text-base)",
                          border: "1px solid var(--border-base)",
                        }}
                        title="新建文件夹"
                        aria-label="新建文件夹"
                      >
                        <FolderPlus class="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => { void refreshTree("", { treatAsDirectory: true }); }}
                        class="inline-flex items-center justify-center rounded-md p-1.5 transition-colors"
                        style={{
                          background: "var(--surface-inset)",
                          color: "var(--text-base)",
                          border: "1px solid var(--border-base)",
                        }}
                        title="刷新文件树"
                        aria-label="刷新文件树"
                      >
                        <RefreshCw class="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowHiddenFiles((value) => !value)}
                        class="inline-flex items-center justify-center rounded-md p-1.5 transition-colors"
                        style={{
                          background: showHiddenFiles() ? "var(--interactive-base)" : "var(--surface-inset)",
                          color: showHiddenFiles() ? "var(--text-on-interactive)" : "var(--text-base)",
                          border: "1px solid var(--border-base)",
                        }}
                        title={showHiddenFiles() ? "隐藏系统文件" : "显示隐藏文件"}
                        aria-label={showHiddenFiles() ? "隐藏系统文件" : "显示隐藏文件"}
                      >
                        <Show when={showHiddenFiles()} fallback={<Eye class="w-3.5 h-3.5" />}>
                          <EyeOff class="w-3.5 h-3.5" />
                        </Show>
                      </button>
                      <button
                        type="button"
                        onClick={() => { void openCleanupDialog(); }}
                        class="inline-flex items-center justify-center rounded-md p-1.5 transition-colors"
                        style={{
                          background: "var(--surface-inset)",
                          color: "var(--text-base)",
                          border: "1px solid var(--border-base)",
                        }}
                        title="清理工作区"
                        aria-label="清理工作区"
                      >
                        <Trash2 class="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerUpload("")}
                        class="inline-flex items-center justify-center rounded-md p-1.5 transition-colors"
                        style={{
                          background: "var(--surface-inset)",
                          color: "var(--text-base)",
                          border: "1px solid var(--border-base)",
                          opacity: uploading() ? 0.7 : 1,
                        }}
                        disabled={uploading()}
                        title="上传文件"
                        aria-label="上传文件"
                      >
                        <Upload class="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div class="flex-1 min-h-0 overflow-auto px-2 py-2">
                    <FileTree
                      path=""
                      modified={diffFiles()}
                      kinds={kinds()}
                      active={activeTab() ?? selected() ?? undefined}
                      showHidden={showHiddenFiles()}
                      onFileClick={handleFileClick}
                      onNodeContextMenu={(node, event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        openContextMenu({
                          node,
                          directoryPath: node.type === "directory" ? node.path : parentRelativePath(node.path),
                          x: event.clientX,
                          y: event.clientY,
                        });
                      }}
                      onDirectoryDrop={(dirPath, files) => {
                        void uploadFiles(dirPath, files);
                      }}
                    />
                  </div>
                </div>
              </Tabs.Content>
            </Tabs>
          </>
        }
      >
        {/* File Viewer Content */}
        <div class="flex flex-col flex-1 min-h-0 relative">
          <div
            class="flex items-center justify-end px-2 py-1 shrink-0"
            style={{ "border-bottom": "1px solid var(--border-base)" }}
          >
            <button
              onClick={() => layout.review.close()}
              class="p-1 rounded hover:bg-black/5 dark:hover:bg-white/5"
              style={{ color: "var(--icon-weak)" }}
            >
              <ChevronRight class="w-4 h-4" />
            </button>
          </div>
          <FileViewer path={activeTab()!} onDirtyChange={setTabDirty} />
        </div>
      </Show>
      <Show when={contextMenu()}>
        {(menu) => (
          <div
            class="fixed z-[200] min-w-[160px] rounded-md shadow-lg p-1"
            style={{
              left: `${menu().x}px`,
              top: `${menu().y}px`,
              background: "var(--background-base)",
              border: "1px solid var(--border-base)",
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <Show when={!menu().node}>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  void createFile(menu().directoryPath);
                  closeContextMenu();
                }}
              >
                <FilePlus class="w-3.5 h-3.5" />
                新建文件
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  triggerUpload(menu().directoryPath);
                  closeContextMenu();
                }}
              >
                <Upload class="w-3.5 h-3.5" />
                上传文件
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  void createFolder(menu().directoryPath);
                  closeContextMenu();
                }}
              >
                <FolderPlus class="w-3.5 h-3.5" />
                新建文件夹
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  void refreshTree("", { treatAsDirectory: true });
                  closeContextMenu();
                }}
              >
                <RefreshCw class="w-3.5 h-3.5" />
                刷新文件树
              </button>
            </Show>
            <Show
              when={menu().node && menu().node!.type === "directory"}
              fallback={
                <Show when={menu().node}>
                  <button
                    type="button"
                    class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--text-base)" }}
                    onClick={() => {
                      openFileNode(menu().node!);
                      closeContextMenu();
                    }}
                  >
                    <Show when={isDocumentPreviewPath(menu().node!.path)} fallback={<FileCode class="w-3.5 h-3.5" />}>
                      <ExternalLink class="w-3.5 h-3.5" />
                    </Show>
                    {isDocumentPreviewPath(menu().node!.path) ? "新页面预览" : "打开"}
                  </button>
                  <button
                    type="button"
                    class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--text-base)" }}
                    onClick={() => {
                      void renameNode(menu().node!);
                      closeContextMenu();
                    }}
                  >
                    <Pencil class="w-3.5 h-3.5" />
                    重命名
                  </button>
                  <button
                    type="button"
                    class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--text-base)" }}
                    onClick={() => {
                      downloadNode(menu().node!);
                      closeContextMenu();
                    }}
                  >
                    <Download class="w-3.5 h-3.5" />
                    下载文件
                  </button>
                  <button
                    type="button"
                    class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--text-base)" }}
                    onClick={() => {
                      void copyPath(menu().node!.path);
                      closeContextMenu();
                    }}
                  >
                    <FileCode class="w-3.5 h-3.5" />
                    复制路径
                  </button>
                  <Show when={menu().node && isArchiveName(menu().node!.name)}>
                    <button
                      type="button"
                      class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                      style={{ color: "var(--text-base)" }}
                      onClick={() => {
                        void extractArchive(menu().node!);
                        closeContextMenu();
                      }}
                    >
                      <ArchiveRestore class="w-3.5 h-3.5" />
                      解压到当前目录
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--icon-critical-base)" }}
                    onClick={() => {
                      void deleteNode(menu().node!);
                      closeContextMenu();
                    }}
                  >
                    <Trash2 class="w-3.5 h-3.5" />
                    删除
                  </button>
                </Show>
              }
            >
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  void renameNode(menu().node!);
                  closeContextMenu();
                }}
              >
                <Pencil class="w-3.5 h-3.5" />
                重命名
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  void createFile(menu().node!.path);
                  closeContextMenu();
                }}
              >
                <FilePlus class="w-3.5 h-3.5" />
                新建文件
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  void createFolder(menu().node!.path);
                  closeContextMenu();
                }}
              >
                <FolderPlus class="w-3.5 h-3.5" />
                新建文件夹
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  triggerUpload(menu().node!.path);
                  closeContextMenu();
                }}
              >
                <Upload class="w-3.5 h-3.5" />
                上传到此处
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  downloadNode(menu().node!);
                  closeContextMenu();
                }}
              >
                <Download class="w-3.5 h-3.5" />
                下载为压缩包
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--text-base)" }}
                onClick={() => {
                  void copyPath(menu().node!.path);
                  closeContextMenu();
                }}
              >
                <FileCode class="w-3.5 h-3.5" />
                复制路径
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2 px-2 py-1.5 rounded text-xs text-left hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: "var(--icon-critical-base)" }}
                onClick={() => {
                  void deleteNode(menu().node!);
                  closeContextMenu();
                }}
              >
                <Trash2 class="w-3.5 h-3.5" />
                删除
              </button>
            </Show>
          </div>
        )}
      </Show>
      <Show when={cleanupOpen()}>
        <Portal>
          <div
            class="fixed inset-0 z-[300] flex items-start justify-center px-4 pt-[8vh]"
            style={{ background: "color-mix(in srgb, var(--background-base) 45%, transparent)" }}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setCleanupOpen(false);
            }}
          >
            <div
              class="w-full max-w-lg rounded-lg shadow-xl overflow-hidden"
              style={{
                background: "var(--background-base)",
                border: "1px solid var(--border-base)",
              }}
              role="dialog"
              aria-modal="true"
            >
              <div class="flex items-center justify-between px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                <div>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>清理工作区</h2>
                  <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>只会删除缓存、依赖和可重新生成目录，不会清理源码和用户文档。</p>
                </div>
                <button
                  type="button"
                  class="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: "var(--icon-weak)" }}
                  onClick={() => setCleanupOpen(false)}
                  aria-label="关闭"
                >
                  <X class="w-4 h-4" />
                </button>
              </div>
              <div class="max-h-[52vh] overflow-auto p-3">
                <Show when={!cleanupLoading()} fallback={<div class="flex items-center justify-center gap-2 py-8"><Spinner class="w-4 h-4" /><span class="text-sm" style={{ color: "var(--text-weak)" }}>正在扫描...</span></div>}>
                  <Show when={cleanupItems().length > 0} fallback={<div class="py-8 text-center text-sm" style={{ color: "var(--text-weak)" }}>当前没有可清理项。</div>}>
                    <div class="space-y-2">
                      <For each={cleanupItems()}>
                        {(item) => (
                          <label
                            class="flex items-start gap-3 rounded-md px-3 py-2 cursor-pointer"
                            style={{
                              background: "var(--surface-inset)",
                              border: "1px solid var(--border-base)",
                            }}
                          >
                            <input
                              type="checkbox"
                              class="mt-1 accent-[var(--interactive-base)]"
                              checked={!!cleanupSelected()[item.path]}
                              onChange={(event) => {
                                const checked = event.currentTarget.checked;
                                setCleanupSelected((current) => ({ ...current, [item.path]: checked }));
                              }}
                            />
                            <div class="min-w-0 flex-1">
                              <div class="flex items-center gap-2">
                                <span class="text-sm font-medium truncate" style={{ color: "var(--text-strong)" }}>{item.label}</span>
                                <span class="text-xs shrink-0" style={{ color: item.risk === "safe" ? "rgb(5,150,105)" : "var(--text-weak)" }}>{item.size}</span>
                              </div>
                              <div class="text-xs mt-0.5 truncate" style={{ color: "var(--text-weak)" }}>{item.path}</div>
                              <p class="text-xs mt-1 leading-5" style={{ color: "var(--text-base)" }}>{item.description}</p>
                            </div>
                          </label>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
              </div>
              <div class="flex items-center justify-between gap-3 px-4 py-3" style={{ "border-top": "1px solid var(--border-base)" }}>
                <span class="text-xs" style={{ color: "var(--text-weak)" }}>
                  已选择 {selectedCleanupItems().length} 项，约 {formatCleanupBytes(selectedCleanupSize())}
                </span>
                <div class="flex items-center gap-2">
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{ background: "transparent", border: "1px solid var(--border-base)", color: "var(--text-base)" }}
                    onClick={() => setCleanupOpen(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={cleanupLoading() || selectedCleanupItems().length === 0}
                    class="px-3 py-1.5 rounded-md text-sm transition-colors disabled:opacity-50"
                    style={{ background: "var(--icon-critical-base)", color: "var(--text-on-interactive)" }}
                    onClick={() => { void runWorkspaceCleanup(); }}
                  >
                    清理
                  </button>
                </div>
              </div>
            </div>
          </div>
        </Portal>
      </Show>
      <Show when={nameDialog()}>
        {(dialog) => (
          <Portal>
            <div
              class="fixed inset-0 z-[300] flex items-start justify-center px-4 pt-[12vh]"
              style={{ background: "color-mix(in srgb, var(--background-base) 45%, transparent)" }}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeNameDialog(null);
              }}
            >
              <form
                class="w-full max-w-sm rounded-lg shadow-xl"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
                onSubmit={(event) => {
                  event.preventDefault();
                  submitNameDialog();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    closeNameDialog(null);
                  }
                }}
              >
                <div class="flex items-center justify-between px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    {dialog().title}
                  </h2>
                  <button
                    type="button"
                    class="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--icon-weak)" }}
                    onClick={() => closeNameDialog(null)}
                    aria-label="关闭"
                  >
                    <X class="w-4 h-4" />
                  </button>
                </div>
                <div class="px-4 py-4 space-y-2">
                  <label class="block text-xs" style={{ color: "var(--text-base)" }}>
                    {dialog().label}
                  </label>
                  <input
                    class="w-full rounded-md px-3 py-2 text-sm outline-none"
                    style={{
                      background: "var(--surface-inset)",
                      border: "1px solid var(--border-base)",
                      color: "var(--text-strong)",
                    }}
                    value={nameDialogValue()}
                    onInput={(event) => setNameDialogValue(event.currentTarget.value)}
                    ref={(el) => {
                      queueMicrotask(() => {
                        el.focus();
                        el.select();
                      });
                    }}
                  />
                </div>
                <div class="flex justify-end gap-2 px-4 py-3" style={{ "border-top": "1px solid var(--border-base)" }}>
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{
                      background: "transparent",
                      border: "1px solid var(--border-base)",
                      color: "var(--text-base)",
                    }}
                    onClick={() => closeNameDialog(null)}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={!nameDialogValue().trim()}
                    class="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{
                      background: nameDialogValue().trim() ? "var(--interactive-base)" : "var(--surface-inset)",
                      color: nameDialogValue().trim() ? "var(--text-on-interactive)" : "var(--text-disabled)",
                    }}
                  >
                    {dialog().confirmText}
                  </button>
                </div>
              </form>
            </div>
          </Portal>
        )}
      </Show>
      <Show when={confirmDialog()}>
        {(dialog) => (
          <Portal>
            <div
              class="fixed inset-0 z-[300] flex items-start justify-center px-4 pt-[12vh]"
              style={{ background: "color-mix(in srgb, var(--background-base) 45%, transparent)" }}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeConfirmDialog(false);
              }}
            >
              <div
                class="w-full max-w-sm rounded-lg shadow-xl"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
                role="dialog"
                aria-modal="true"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    closeConfirmDialog(false);
                  }
                }}
              >
                <div class="flex items-center justify-between px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    {dialog().title}
                  </h2>
                  <button
                    type="button"
                    class="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--icon-weak)" }}
                    onClick={() => closeConfirmDialog(false)}
                    aria-label="关闭"
                  >
                    <X class="w-4 h-4" />
                  </button>
                </div>
                <p class="px-4 py-4 text-sm leading-6" style={{ color: "var(--text-base)" }}>
                  {dialog().message}
                </p>
                <div class="flex justify-end gap-2 px-4 py-3" style={{ "border-top": "1px solid var(--border-base)" }}>
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{
                      background: "transparent",
                      border: "1px solid var(--border-base)",
                      color: "var(--text-base)",
                    }}
                    onClick={() => closeConfirmDialog(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{
                      background: dialog().critical ? "var(--icon-critical-base)" : "var(--interactive-base)",
                      color: "var(--text-on-interactive)",
                    }}
                    onClick={() => closeConfirmDialog(true)}
                    ref={(el) => queueMicrotask(() => el.focus())}
                  >
                    {dialog().confirmText}
                  </button>
                </div>
              </div>
            </div>
          </Portal>
        )}
      </Show>
    </div>
  );
}
