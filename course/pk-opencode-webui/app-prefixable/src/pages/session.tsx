import {
  batch,
  createSignal,
  createResource,
  Show,
  For,
  onMount,
  createEffect,
  onCleanup,
  createMemo,
  on,
  untrack,
} from "solid-js";
import { useParams, useNavigate } from "@solidjs/router";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { useSDK } from "../context/sdk";
import { useEvents } from "../context/events";
import { useSync } from "../context/sync";
import { useProviders } from "../context/providers";
import { usePermission } from "../context/permission";
import { useLayout } from "../context/layout";
import { useBranding } from "../context/branding";
import { useSavedPrompts, type PromptScope } from "../context/saved-prompts";
import { useTerminal } from "../context/terminal";
import { useConfig } from "../context/config";
import { useCommand } from "../context/command";
import { MessageTimeline } from "../components/message-timeline";
import { PickerDialog } from "../components/picker-dialog";
import { QuestionPrompt } from "../components/question-prompt";
import { PermissionPrompt } from "../components/permission-prompt";
import { SessionInfo } from "../components/session-info";
import { SessionHeader } from "../components/session-header";
import { FollowupDock } from "../components/followup-dock";
import { ReviewPanel } from "../components/review-panel";
import { ResizeHandle } from "../components/resize-handle";
import { base64Encode, base64Decode } from "../utils/path";
import type { Part, QuestionRequest, TextPart } from "../sdk/client";
import type { DisplayMessage } from "../types/message";
import { Plus, Paperclip, Upload, Bookmark, SendHorizontal, Settings } from "lucide-solid";
import { Portal } from "solid-js/web";
import { ContextItems, type FileContext } from "../components/context-items";
import { FilePickerDialog } from "../components/file-picker-dialog";
import { SkillPickerDialog } from "../components/skill-picker-dialog";
import {
  ImageAttachments,
  type ImageAttachment,
} from "../components/image-attachments";
import {
  uploadAttachment,
  uploadWorkspaceFile,
  type MarketplaceSkill,
  type UploadedAttachment,
} from "../utils/extended-api";
import { getContextTokens } from "../utils/tokens";
import {
  readMultiAgentSettings,
  updateMultiAgentSettings,
  type MultiAgentSettings,
} from "../utils/multi-agent";
import { sessionQuestionRequest } from "../utils/session-tree-request";
import { createRootSession } from "../utils/root-session";
import {
  createSessionWithPrompt as createAndSendPrompt,
  formatStartError,
  startSessionError,
} from "../utils/session-start";

const CHAT_UPLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;

interface SkillContext {
  key: string
  skillKey: string
  title: string
  summary: string
  content: string
  source?: string
  relativeDir?: string
  fileCount?: number
  templateCount?: number
  scriptCount?: number
  assetCount?: number
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  for (const unit of units) {
    if (value < 1024 || unit === "GB") return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`
    value /= 1024
  }
  return `${bytes} B`
}

function extensionFromName(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith(".tar.gz")) return "tar.gz"
  if (lower.endsWith(".tar.bz2")) return "tar.bz2"
  if (lower.endsWith(".tar.xz")) return "tar.xz"
  const idx = lower.lastIndexOf(".")
  return idx === -1 ? "" : lower.slice(idx + 1)
}

type UploadedFileKind = "text" | "code" | "pdf" | "office" | "spreadsheet" | "archive" | "image" | "audio" | "video" | "binary"

function uploadedFileKind(name: string, mime: string): UploadedFileKind {
  const ext = extensionFromName(name)
  if (mime.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(ext)) return "image"
  if (mime.startsWith("audio/") || ["mp3", "wav", "m4a", "flac", "ogg"].includes(ext)) return "audio"
  if (mime.startsWith("video/") || ["mp4", "mov", "avi", "mkv", "webm"].includes(ext)) return "video"
  if (mime === "application/pdf" || ext === "pdf") return "pdf"
  if (["doc", "docx", "ppt", "pptx", "odt", "odp"].includes(ext)) return "office"
  if (["xls", "xlsx", "ods"].includes(ext)) return "spreadsheet"
  if (["zip", "tar", "tar.gz", "tgz", "tar.bz2", "tar.xz", "gz", "rar", "7z"].includes(ext)) return "archive"
  if (["js", "jsx", "ts", "tsx", "py", "go", "java", "c", "cpp", "cs", "rs", "php", "rb", "sh", "sql", "html", "css", "json", "yaml", "yml", "xml"].includes(ext)) return "code"
  if (mime.startsWith("text/") || ["txt", "md", "markdown", "csv", "log"].includes(ext)) return "text"
  return "binary"
}

function fileReadHint(file: UploadedAttachment) {
  const kind = uploadedFileKind(file.filename || file.relativePath, file.mime || "")
  switch (kind) {
    case "text":
    case "code":
      return "文本/代码文件：可直接读取内容；较大文件请先按片段查看。"
    case "pdf":
      return "PDF：先用可用工具提取文本、页数和标题结构；需要表格/图片时再做专项转换或截图/OCR。"
    case "office":
      return "Office 文档：优先转换为文本/HTML/PDF 后分析；PPT 需要关注页标题、页面顺序和图表说明。"
    case "spreadsheet":
      return "表格文件：优先读取工作表名称、表头、行列规模和关键样例，再按用户目标分析。"
    case "archive":
      return "压缩包：先解压或列出目录结构，再选择相关文件读取；不要只根据压缩包名称判断内容。"
    case "image":
      return "图片：如果模型支持视觉可直接分析；否则请用 OCR/图片工具提取文字、尺寸和主要元素。"
    case "audio":
      return "音频：需要转写或提取元信息后再分析。"
    case "video":
      return "视频：需要抽帧、转写或提取元信息后再分析。"
    default:
      return "二进制文件：先判断文件类型和大小，再选择合适工具转换或读取。"
  }
}

type LegacyFilePart = Part & {
  type: "file"
  mime?: string
  filename?: string
  url?: string
  source?: { type?: string; path?: string }
}

function isLegacyFilePart(part: Part): part is LegacyFilePart {
  return part.type === "file"
}

function legacyFilePartText(part: LegacyFilePart) {
  const filename = part.filename || part.source?.path?.split("/").pop() || "未命名文件"
  const path = part.source?.type === "file" && part.source.path ? part.source.path : ""
  const mime = part.mime ? `\n类型：${part.mime}` : ""
  const pathText = path ? `\n路径：${path}` : ""
  const hint = path
    ? "请通过上述工作区路径读取、转换或解析该文件；不要假设文件内容已经直接进入模型上下文。"
    : "该历史附件已转换为文本引用；如需继续分析，请在工作区文件树中确认文件路径后再引用。"
  return `已上传文件：${filename}${pathText}${mime}\n${hint}`
}

function hasOpenAIFilePartError(value: unknown) {
  const text = formatStartError(value).toLowerCase()
  return text.includes("unknown variant") && text.includes("file") && text.includes("expected") && text.includes("text")
}

function randomId() {
  const cryptoObj = globalThis.crypto
  if (typeof cryptoObj?.randomUUID === "function") return cryptoObj.randomUUID()
  if (typeof cryptoObj?.getRandomValues === "function") {
    const bytes = new Uint8Array(16)
    cryptoObj.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`
}

interface Command {
  id: string;
  title: string;
  description?: string;
  slash?: string;
  onSelect: () => void;
}

// Per-session draft storage — module-level because SolidJS Router reuses
// the component instance when only the :id param changes.
interface SessionDraft {
  text: string;
  files: FileContext[];
  images: ImageAttachment[];
  height: string;
  drag: number;
}
const drafts = new Map<string, SessionDraft>();

// Composite key for the drafts Map so drafts are scoped to a directory+session
// pair. Uses "__new__" as sentinel when there is no session id yet.
function draftKey(dir: string, id?: string) {
  return `${dir}:${id ?? "__new__"}`;
}

interface FollowupItem {
  id: string;
  text: string;
}

function followupStorageKey(dir: string) {
  return `opencode.followup.${dir}`;
}

function followupAutoSendStorageKey(dir: string) {
  return `opencode.followup.auto-send.${dir}`;
}

function normalizeFollowupList(value: unknown) {
  if (!Array.isArray(value)) return;
  const next: FollowupItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = (item as { id?: unknown }).id;
    const text = (item as { text?: unknown }).text;
    if (typeof id !== "string" || typeof text !== "string") continue;
    next.push({ id, text });
  }
  return next;
}

function antcodeRequestText(userRequest: string) {
  const trimmed = userRequest.trim();
  return trimmed || "用户没有输入文字，但本次消息包含附件、文件引用或 Skill 上下文，请结合这些上下文完成编程任务。";
}

function buildAntcodeMultiAgentPipeline(userRequest: string) {
  const request = antcodeRequestText(userRequest);
  return {
    initial: `你是 AntCode 多 Agent 协同编程流水线的 Planner。用户真实需求如下：
<user_request>
${request}
</user_request>

请先进入 Planner 角色，只完成规划和代码库侦察，不要直接大规模改代码。

必须输出：
1. 你理解的目标和验收标准。
2. 需要优先阅读或修改的文件。
3. 实施步骤，按最小可交付顺序排列。
4. 需要运行的静态检查、测试、构建命令。
5. 如果任务涉及前后端，请给出启动命令候选、端口和预览 URL 生成思路。
6. 风险、缺口和需要后续 Coder 注意的点。

规划要让后续 Coder 可以直接执行。`,
    followups: [
      `[Coder] 继续执行 AntCode 多 Agent 流水线。请根据 Planner 的计划实现用户需求。

用户真实需求：
<user_request>
${request}
</user_request>

要求：
1. 先检查相关文件，再做最小必要改动。
2. 保持现有架构和代码风格，不做无关重构。
3. 如果需要新增配置、脚本或服务入口，请同步更新调用处。
4. 完成后总结改动文件、核心行为和还没验证的事项。`,
      `[Reviewer] 继续执行 AntCode 多 Agent 流水线。请审查刚才 Coder 的改动。

用户真实需求：
<user_request>
${request}
</user_request>

要求：
1. 优先找 bug、回归风险、安全/权限问题、并发问题、缺失测试。
2. 对明确的小问题直接修复；对高风险问题给出具体修复指令。
3. 不要重复 Planner/Coder 的总结，只输出审查结论、修复内容和剩余风险。`,
      `[Tester] 继续执行 AntCode 多 Agent 流水线。请运行适合当前项目的检查、测试或构建命令。

用户真实需求：
<user_request>
${request}
</user_request>

要求：
1. 先根据项目文件判断应该跑哪些命令。
2. 实际执行命令并读取失败日志。
3. 如果失败原因明确，进行一轮修复后重跑关键命令。
4. 最终输出通过/失败的命令、关键日志摘要和未解决问题。`,
      `[Runner] 继续执行 AntCode 多 Agent 流水线。请为用户启动可运行结果。

用户真实需求：
<user_request>
${request}
</user_request>

要求：
1. 自动识别前端、后端或全栈项目的启动方式。
2. 启动服务时优先监听 0.0.0.0，并避免短命令超时导致进程退出。
3. 如果发现 localhost、127.0.0.1 或 0.0.0.0 的端口，请转换为 AntCode 可点击预览地址。
4. 最终输出前端地址、后端地址、启动命令、日志摘要和仍需用户处理的问题。`,
    ],
  };
}

export function Session() {
  const params = useParams<{ dir: string; id?: string }>();
  const navigate = useNavigate();
  const { client, directory, url } = useSDK();
  const events = useEvents();
  const sync = useSync();
  const providers = useProviders();
  const permission = usePermission();
  const layout = useLayout();
  const branding = useBranding();
  const savedPrompts = useSavedPrompts();
  const terminal = useTerminal();
  const appConfig = useConfig();
  const command = useCommand();

  onMount(() => {
    layout.info.close();
  });

  const [sessionId, setSessionId] = createSignal(params.id);

  // Per-session model: reads from providers.sessionModels, falls back to global default
  const sessionModel = createMemo(() => {
    const id = sessionId();
    if (!id) return providers.selectedModel;
    return providers.getSessionModel(id) ?? providers.selectedModel;
  });

  const modelDetails = createMemo(() => {
    const model = sessionModel();
    if (!model) return;
    const provider = providers.providers.find((p) => p.id === model.providerID);
    if (!provider) return;
    const item = provider.models[model.modelID];
    if (!item) return;
    return { provider, model: item };
  });
  const modelLabel = createMemo(() => {
    const item = modelDetails();
    if (!item) return null;
    return item.model.name || item.model.id;
  });
  const configuredVariant = createMemo(() =>
    providers.variant.configured(sessionModel(), providers.selectedAgent),
  );
  const variantItems = createMemo(() => providers.variant.list(sessionModel()));
  const currentVariant = createMemo(() =>
    providers.variant.current(sessionId(), sessionModel(), providers.selectedAgent),
  );

  // Unified toast system — only one toast visible at a time
  const [toastMessage, setToastMessage] = createSignal<string | null>(null);
  const [toastVariant, setToastVariant] = createSignal<"default" | "hint" | "error">("default");
  const toastMsgTimer: { id: ReturnType<typeof setTimeout> | null } = { id: null };
  onCleanup(() => { if (toastMsgTimer.id !== null) clearTimeout(toastMsgTimer.id); });
  onCleanup(() => {
    for (const attachment of imageAttachments()) {
      if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    }
  });
  onCleanup(() => {
    if (inputResizeFrame !== undefined) cancelAnimationFrame(inputResizeFrame);
  });

  function hideToast() {
    if (toastMsgTimer.id !== null) clearTimeout(toastMsgTimer.id);
    toastMsgTimer.id = null;
    setToastMessage(null);
  }

  function showToast(msg: string, duration = 2500, variant: "default" | "hint" | "error" = "default") {
    if (toastMsgTimer.id !== null) clearTimeout(toastMsgTimer.id);
    setToastMessage(msg);
    setToastVariant(variant);
    toastMsgTimer.id = setTimeout(() => hideToast(), duration);
  }

  // Instructions active state
  const [instructionsActive, setInstructionsActive] = createSignal(false);
  onMount(() => {
    client.config
      .get()
      .then((res) => {
        const cfg = res.data as { instructions?: string[] } | undefined;
        setInstructionsActive((cfg?.instructions ?? []).length > 0);
      })
      .catch(() => {});
  });

  // Helper to get the current directory slug
  const dirSlug = createMemo(() =>
    directory ? base64Encode(directory) : params.dir,
  );

  // Saved prompt picker items for /prompt command
  const promptPickerItems = createMemo(() =>
    savedPrompts.prompts().map((p) => ({
      id: p.id,
      title: p.title,
      description: p.text.length > 80 ? p.text.slice(0, 80) + "..." : p.text,
      group: p.scope === "project" ? "项目" : "全局",
    })),
  );

  const [input, setInput] = createSignal("");
  const hasInputText = createMemo(() => input().trim().length > 0);
  const [dragHeight, setDragHeight] = createSignal(0); // 0 = no manual drag, positive = user-set minimum
  const [optimisticMessage, setOptimisticMessage] =
    createSignal<DisplayMessage | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [processing, setProcessing] = createSignal(false);
  const [loadingHistory, setLoadingHistory] = createSignal(false);
  const [creatingSession, setCreatingSession] = createSignal(false);

  // Find the Nth-from-last user message (1-indexed: 1 = last, 2 = second-to-last)
  function getNthLastUserMsg(msgs: DisplayMessage[], n: number) {
    let count = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role !== "user") continue;
      count++;
      if (count === n) return msgs[i];
    }
    return undefined;
  }

  // Extract text content from message parts with optional separator and truncation
  function textFromParts(parts: Part[], separator = " ", maxLen?: number) {
    const text = parts
      .filter((p): p is TextPart => p.type === "text")
      .map((p) => p.text)
      .join(separator);
    if (maxLen && text.length > maxLen) return text.slice(0, maxLen) + "...";
    return text;
  }

  const legacyFilePartFixing = new Set<string>();

  async function sanitizeLegacyFileParts(id: string, opts?: { refetch?: boolean }) {
    if (!id || legacyFilePartFixing.has(id)) return false;
    legacyFilePartFixing.add(id);
    try {
      let messages = sync.messages(id);
      if (opts?.refetch || messages.length === 0) {
        const res = await client.session.messages({ sessionID: id });
        messages = (res.data ?? []) as typeof messages;
      }

      const fileParts = messages.flatMap((message) =>
        message.parts
          .filter(isLegacyFilePart)
          .map((part) => ({ messageID: message.info.id, part })),
      );
      if (fileParts.length === 0) return false;

      let changed = false;
      for (const item of fileParts) {
        const part = item.part;
        if (!part.id || !item.messageID) continue;
        const replacement = {
          id: part.id,
          sessionID: id,
          messageID: item.messageID,
          type: "text",
          text: legacyFilePartText(part),
          metadata: {
            antcodeLegacyFilePart: true,
            filename: part.filename,
            mime: part.mime,
            path: part.source?.path,
          },
        };
        const res = await client.part.update({
          sessionID: id,
          messageID: item.messageID,
          partID: part.id,
          directory,
          part: replacement as unknown as Part,
        });
        if ("error" in res && res.error) {
          throw new Error(formatStartError(res.error));
        }
        changed = true;
      }

      if (changed) {
        await sync.session.sync(id);
        console.info("[Session] Sanitized legacy file parts:", fileParts.length);
      }
      return changed;
    } catch (err) {
      console.warn("[Session] Failed to sanitize legacy file parts:", err);
      setError(`历史附件引用自动修复失败：${formatStartError(err)}。请刷新页面或新建会话后重试。`);
      return false;
    } finally {
      legacyFilePartFixing.delete(id);
    }
  }

  function visibleSyncMessages(id: string) {
    const msgs = sync.messages(id);
    const revertID = sync.session.get(id)?.revert?.messageID;
    if (!revertID) return msgs;
    const revertIndex = msgs.findIndex((msg) => msg.info.id === revertID);
    if (revertIndex === -1) return msgs;
    return msgs.slice(0, revertIndex);
  }

  // Viewport-aware maximum matching the CSS max-height on the textarea
  function maxInputHeight() {
    return Math.max(200, window.innerHeight - 200);
  }

  // Clamp height to at least the drag floor but no more than viewport max
  function clampInputHeight(el: HTMLTextAreaElement) {
    el.style.height = "auto";
    const desired = Math.max(dragHeight(), el.scrollHeight);
    el.style.height = `${Math.min(maxInputHeight(), desired)}px`;
  }

  let inputResizeFrame: number | undefined;
  function scheduleInputHeightClamp(el: HTMLTextAreaElement) {
    if (inputResizeFrame !== undefined) {
      cancelAnimationFrame(inputResizeFrame);
    }
    inputResizeFrame = requestAnimationFrame(() => {
      inputResizeFrame = undefined;
      clampInputHeight(el);
    });
  }

  // Set textarea value, trigger auto-grow, and focus — bypasses input handler
  // to avoid slash-command detection when restored text starts with "/"
  function applyInputAndAutogrow(el: HTMLTextAreaElement, text: string) {
    setInput(text);
    const nativeSet = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    nativeSet?.call(el, text);
    clampInputHeight(el);
    requestAnimationFrame(() => el.focus());
  }

  // Fork picker items: user messages in reverse chronological order
  const forkPickerItems = createMemo(() => {
    const id = sessionId();
    if (!id) return [];
    const msgs = visibleSyncMessages(id);
    return msgs
      .filter((m) => m.info.role === "user")
      .sort((a, b) => b.info.time.created - a.info.time.created)
      .map((m) => {
        const preview = textFromParts(m.parts, " ", 80);
        const date = new Date(m.info.time.created);
        const timestamp = date.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
        return {
          id: m.info.id,
          title: preview || (m.parts && m.parts.length > 0 ? "（附件消息）" : "（空消息）"),
          description: timestamp,
        };
      });
  });
  const [showSlashPopover, setShowSlashPopover] = createSignal(false);
  const [slashQuery, setSlashQuery] = createSignal("");
  const [slashIndex, setSlashIndex] = createSignal(0);
  const [showModelPicker, setShowModelPicker] = createSignal(false);
  const [showVariantPicker, setShowVariantPicker] = createSignal(false);
  const [showAgentPicker, setShowAgentPicker] = createSignal(false);
  const [showPromptPicker, setShowPromptPicker] = createSignal(false);
  const [promptPickerFilter, setPromptPickerFilter] = createSignal("");
  const [showFilePicker, setShowFilePicker] = createSignal(false);
  const [filePickerMode, setFilePickerMode] = createSignal<"attach" | "mention">("attach");
  const [filePickerFilter, setFilePickerFilter] = createSignal("");
  const [showSkillPicker, setShowSkillPicker] = createSignal(false);
  const [skillPickerFilter, setSkillPickerFilter] = createSignal("");
  const [skillPickerMode, setSkillPickerMode] = createSignal<"mention" | "command">("mention");
  const [showForkPicker, setShowForkPicker] = createSignal(false);
  const [showSavePrompt, setShowSavePrompt] = createSignal(false);
  const [savePromptTitle, setSavePromptTitle] = createSignal("");
  const [savePromptBody, setSavePromptBody] = createSignal("");
  const [savePromptScope, setSavePromptScope] = createSignal<PromptScope>(
    savedPrompts.canUseProjectScope() ? "project" : "global",
  );

  const [fileContext, setFileContext] = createSignal<FileContext[]>([]);
  const [skillContext, setSkillContext] = createSignal<SkillContext[]>([]);
  const [imageAttachments, setImageAttachments] = createSignal<
    ImageAttachment[]
  >([]);
  const [followups, setFollowups] = createSignal<FollowupItem[]>([]);
  const [followupSending, setFollowupSending] = createSignal<string | undefined>();
  const [followupAutoSend, setFollowupAutoSend] = createSignal(
    (() => {
      const id = params.id;
      if (!id) return true;
      return readFollowupAutoSendMap()[id] ?? true;
    })(),
  );
  const [followupAutoPaused, setFollowupAutoPaused] = createSignal<string | undefined>();
  const [followupAutoPending, setFollowupAutoPending] = createSignal(false);
  const followupAutoStatus = { previous: undefined as string | undefined };
  const [multiAgentEnabled, setMultiAgentEnabled] = createSignal(
    readMultiAgentSettings(params.dir).enabled,
  );
  const [multiAgentSettings, setMultiAgentSettings] = createSignal<MultiAgentSettings>(
    readMultiAgentSettings(params.dir),
  );
  const autoDisabledTokenGuard = { key: "" };
  const [error, setError] = createSignal<string | null>(null);
  let fileMentionRange: { start: number; end: number } | null = null;
  let skillMentionRange: { start: number; end: number } | null = null;
  // Use session tree walk to find pending questions from this session or any descendant.
  // This surfaces child/grandchild session questions in the parent session view.
  const pendingQuestion = createMemo(() =>
    sessionQuestionRequest(sync.sessions(), events.pendingQuestions, sessionId()) ?? null,
  );
  const [pendingUserMessageText, setPendingUserMessageText] = createSignal<
    string | null
  >(null);

  const pendingPermissions = createMemo(() => permission.pendingForSession(sessionId() ?? ""));
  const inputBlocked = createMemo(() => !!pendingQuestion() || pendingPermissions().length > 0);

  function clearFollowupStorageKey(dir: string) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(followupStorageKey(dir));
    } catch {
      return;
    }
  }

  function readFollowupMap(dir = params.dir) {
    if (typeof window === "undefined") return {} as Record<string, FollowupItem[] | undefined>;
    const key = followupStorageKey(dir);
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return {} as Record<string, FollowupItem[] | undefined>;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        clearFollowupStorageKey(dir);
        return {} as Record<string, FollowupItem[] | undefined>;
      }
      const map = {} as Record<string, FollowupItem[] | undefined>;
      for (const [id, value] of Object.entries(parsed)) {
        const list = normalizeFollowupList(value);
        if (!list) continue;
        map[id] = list;
      }
      return map;
    } catch {
      clearFollowupStorageKey(dir);
      return {} as Record<string, FollowupItem[] | undefined>;
    }
  }

  function writeFollowupMap(map: Record<string, FollowupItem[] | undefined>, dir = params.dir) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(followupStorageKey(dir), JSON.stringify(map));
    } catch {
      return;
    }
  }

  function setSessionFollowups(id: string, list: FollowupItem[]) {
    const map = readFollowupMap();
    if (list.length === 0) delete map[id];
    if (list.length > 0) map[id] = list;
    writeFollowupMap(map);
    setFollowups(list);
  }

  function clearFollowupAutoSendStorageKey(dir: string) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(followupAutoSendStorageKey(dir));
    } catch {
      return;
    }
  }

  function readFollowupAutoSendMap(dir = params.dir) {
    if (typeof window === "undefined") return {} as Record<string, boolean | undefined>;
    const key = followupAutoSendStorageKey(dir);
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return {} as Record<string, boolean | undefined>;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        clearFollowupAutoSendStorageKey(dir);
        return {} as Record<string, boolean | undefined>;
      }
      const map = {} as Record<string, boolean | undefined>;
      for (const [id, value] of Object.entries(parsed)) {
        if (value === false) map[id] = false;
      }
      return map;
    } catch {
      clearFollowupAutoSendStorageKey(dir);
      return {} as Record<string, boolean | undefined>;
    }
  }

  function writeFollowupAutoSendMap(map: Record<string, boolean | undefined>, dir = params.dir) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(followupAutoSendStorageKey(dir), JSON.stringify(map));
    } catch {
      return;
    }
  }

  function setMultiAgentDefaultEnabled(enabled: boolean) {
    const next = updateMultiAgentSettings(params.dir, { enabled });
    setMultiAgentSettings(next);
    setMultiAgentEnabled(enabled);
  }

  function syncMultiAgentSettings(dir = params.dir) {
    const next = readMultiAgentSettings(dir);
    setMultiAgentSettings(next);
    setMultiAgentEnabled(next.enabled);
  }

  function setSessionFollowupAutoSend(id: string, enabled: boolean) {
    const map = readFollowupAutoSendMap();
    if (enabled) delete map[id];
    if (!enabled) map[id] = false;
    writeFollowupAutoSendMap(map);
    setFollowupAutoSend(enabled);
    if (enabled) setFollowupAutoPaused(undefined);
    if (!enabled) setFollowupAutoPending(false);
  }

  function queueAutoFollowupSend() {
    if (!followupAutoSend()) return;
    if (followups().length === 0) return;
    setFollowupAutoPending(true);
  }

  function followupAutoDeferredMessage() {
    if (inputBlocked()) {
      return pendingQuestion()
        ? "自动发送等待中：请先回复上方待处理的问题，再发送排队中的后续消息。"
        : "自动发送等待中：请先处理上方待确认的权限请求，再发送排队中的后续消息。";
    }
    const model = sessionModel();
    if (!model) return "自动发送等待中：请先选择一个模型，再发送排队中的后续消息。";
    if (!providers.connected.includes(model.providerID)) {
      return `自动发送等待中：提供商“${model.providerID}”尚未连接。`;
    }
    return undefined;
  }

  function isAutoFollowupStatusMessage(message: string | null | undefined) {
    if (!message) return false;
    return message.startsWith("自动发送等待中：") || message.startsWith("自动发送已暂停");
  }

  function clearAutoFollowupStatusError() {
    if (!isAutoFollowupStatusMessage(error())) return;
    setError(null);
  }

  function setAutoFollowupStatusError(message: string) {
    const current = error();
    if (current && !isAutoFollowupStatusMessage(current)) return;
    setError(message);
  }

  function followupSessionAvailable(id: string) {
    const status = events.status[id]?.type;
    if (!status && !events.statusReady()) return false;
    return status !== "busy" && status !== "retry";
  }

  function toggleFollowupAutoSend() {
    const id = sessionId();
    if (!id) return;
    const enabled = !followupAutoSend();
    setSessionFollowupAutoSend(id, enabled);
    clearAutoFollowupStatusError();
    if (!enabled) return;
    if (!followupSessionAvailable(id)) return;
    queueAutoFollowupSend();
  }

  function queueFollowup(text: string) {
    const id = sessionId();
    if (!id) return false;
    const next = [...followups(), { id: randomId(), text }];
    setSessionFollowups(id, next);
    return true;
  }

  function queueFollowups(texts: string[]) {
    const id = sessionId();
    const valid = texts.map((text) => text.trim()).filter(Boolean);
    if (!id || valid.length === 0) return false;
    const next = [
      ...followups(),
      ...valid.map((text) => ({ id: randomId(), text })),
    ];
    setSessionFollowups(id, next);
    return true;
  }

  function queueMultiAgentPipeline(userRequest: string) {
    const id = sessionId();
    if (!id) return false;
    const pipeline = buildAntcodeMultiAgentPipeline(userRequest);
    if (!queueFollowups([pipeline.initial, ...pipeline.followups])) return false;
    setSessionFollowupAutoSend(id, true);
    clearAutoFollowupStatusError();
    queueAutoFollowupSend();
    return true;
  }

  function appendMultiAgentFollowups(id: string, followupTexts: string[]) {
    const valid = followupTexts.map((text) => text.trim()).filter(Boolean);
    if (valid.length === 0) return;
    const next = [
      ...followups(),
      ...valid.map((text) => ({ id: randomId(), text })),
    ];
    setSessionFollowups(id, next);
    setSessionFollowupAutoSend(id, true);
    clearAutoFollowupStatusError();
  }

  function removeFollowup(id: string) {
    const sid = sessionId();
    if (!sid) return;
    setSessionFollowups(
      sid,
      followups().filter((item) => item.id !== id),
    );
  }

  function moveFollowup(id: string, delta: -1 | 1) {
    const sid = sessionId();
    if (!sid) return;
    const list = followups();
    const index = list.findIndex((item) => item.id === id);
    if (index < 0) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= list.length) return;
    const next = [...list];
    const current = next[index];
    next[index] = next[nextIndex];
    next[nextIndex] = current;
    setSessionFollowups(sid, next);
  }

  function reorderFollowup(from: string, to: string) {
    const sid = sessionId();
    if (!sid) return;
    if (from === to) return;
    const list = followups();
    const fromIndex = list.findIndex((item) => item.id === from);
    const toIndex = list.findIndex((item) => item.id === to);
    if (fromIndex < 0 || toIndex < 0) return;
    const next = [...list];
    next.splice(fromIndex, 1);
    next.splice(toIndex, 0, list[fromIndex]);
    setSessionFollowups(sid, next);
  }

  // Double-Escape to abort: track last Escape press timestamp
  const lastEsc = { ts: 0 };

  function cycleVariant() {
    if (variantItems().length === 0) return;
    providers.variant.cycle(sessionId(), sessionModel(), providers.selectedAgent);
  }

  // Track whether the agent was genuinely processing (not initial load)
  const wasProcessing = { value: false };

  // Keep sessionId in sync with URL params and sync session data.
  // Track the composite dir+id key so the effect fires on directory changes too,
  // preventing drafts from leaking across projects when id stays undefined.
  createEffect(on(() => draftKey(params.dir, params.id), (key, prevKey) => {
    const id = params.id;
    console.log("[Session] URL param changed:", key);

    // Save draft from the previous session before switching.
    // Read signals via untrack() so they aren't tracked dependencies.
    if (prevKey && prevKey !== key) {
      const text = untrack(input);
      const files = untrack(fileContext);
      const images = untrack(imageAttachments);
      const meaningful =
        text.trim().length > 0 ||
        (files && files.length > 0) ||
        (images && images.length > 0);

      if (meaningful) {
        drafts.set(prevKey, { text, files, images, height: inputRef?.style.height ?? "", drag: untrack(dragHeight) });
      } else {
        drafts.delete(prevKey);
      }
    }

    setSessionId(id);
    setPendingUserMessageText(null); // Clear pending text on session change
    setFollowupSending(undefined);
    setFollowups(id ? readFollowupMap()[id] ?? [] : []);
    setFollowupAutoSend(id ? readFollowupAutoSendMap()[id] ?? true : true);
    setFollowupAutoPaused(undefined);
    setFollowupAutoPending(false);
    followupAutoStatus.previous = undefined;
    syncMultiAgentSettings(params.dir);

    // Restore draft for the new session (or clear if none saved)
    const saved = drafts.get(key);
    setInput(saved?.text ?? "");
    setFileContext(saved?.files ?? []);
    setImageAttachments(saved?.images ?? []);
    setDragHeight(saved?.drag ?? 0);
    if (inputRef) inputRef.style.height = saved?.height ?? "";
    setShowSlashPopover(false);
    setSlashQuery("");
    setSlashIndex(0);
    wasProcessing.value = false; // Reset to avoid false notifications
    if (id) {
      // Use sync context to load session data - no local state needed
      setLoadingHistory(true);
      setProcessing(false); // Reset processing state for new session
      sync.session.sync(id).then(() => {
        setLoadingHistory(false);
        // Initialize per-session model from existing messages if not already set
        if (!providers.getSessionModel(id)) {
          const msgs = visibleSyncMessages(id);
          for (let i = msgs.length - 1; i >= 0; i--) {
            const info = msgs[i].info;
            if (info.role === "assistant" && info.providerID && info.modelID) {
              providers.setSessionModel(id, { providerID: info.providerID, modelID: info.modelID });
              break;
            }
          }
        }
      });
    } else {
      setLoadingHistory(false);
      setProcessing(false);
    }
  }));

  // Mirror processing state from the global status store so status emitted
  // before this page mounts still initializes the busy indicator correctly.
  createEffect(() => {
    const id = sessionId();
    if (!id) return;
    const type = events.status[id]?.type;
    if (type === "busy" || type === "retry") {
      wasProcessing.value = true;
      setProcessing(true);
      return;
    }
    if (type === "idle") {
      setProcessing(false);
    }
  });

  createEffect(() => {
    const blocked = followupAutoPaused();
    if (!blocked) return;
    if (followups().some((item) => item.id === blocked)) return;
    setFollowupAutoPaused(undefined);
  });

  createEffect(() => {
    const sid = sessionId();
    if (!sid) return;
    const status = events.status[sid]?.type;
    const prev = followupAutoStatus.previous;
    followupAutoStatus.previous = status;
    if (status !== "idle") return;
    if (!prev || prev === "idle") return;
    queueAutoFollowupSend();
  });

  createEffect(() => {
    const sid = sessionId();
    if (!sid) return;
    if (!followupAutoSend()) return;
    if (followupAutoPending()) return;
    if (loading() || followupSending() || processing()) return;
    if (!followupSessionAvailable(sid)) return;
    const next = followups()[0];
    if (!next) return;
    if (followupAutoPaused() === next.id) return;
    const deferred = followupAutoDeferredMessage();
    if (deferred) {
      setAutoFollowupStatusError(deferred);
      return;
    }
    queueAutoFollowupSend();
  });

  createEffect(() => {
    const sid = sessionId();
    if (!sid) return;
    if (!followupAutoPending()) return;
    if (!followupAutoSend()) {
      setFollowupAutoPending(false);
      return;
    }
    if (loading() || followupSending() || processing()) return;
    if (!followupSessionAvailable(sid)) return;
    const next = followups()[0];
    if (!next) {
      setFollowupAutoPending(false);
      return;
    }
    if (followupAutoPaused() === next.id) {
      setFollowupAutoPending(false);
      return;
    }
    const deferred = followupAutoDeferredMessage();
    if (deferred) {
      setAutoFollowupStatusError(deferred);
      return;
    }
    batch(() => {
      setFollowupAutoPending(false);
      void sendFollowupNow(next.id, "auto");
    });
  });

  // Get messages from sync context - reactive, automatically updated via SSE
  // Cache the base messages array to avoid recreating on every call
  const syncMessages = createMemo(() => {
    const id = sessionId();
    if (!id) return [];
    return visibleSyncMessages(id).map((msg) => {
      const info = msg.info;
      if (info.role === "assistant") {
        return {
          id: info.id,
          role: info.role,
          parts: msg.parts,
          error: info.error,
          time: { created: info.time.created, completed: info.time.completed },
          modelID: info.modelID,
          providerID: info.providerID,
          tokens: info.tokens,
        };
      }
      return {
        id: info.id,
        role: info.role,
        parts: msg.parts,
        time: { created: info.time.created },
      };
    });
  });

  const multiAgentTokenUsage = createMemo(() => {
    const msgs = syncMessages();
    for (let i = msgs.length - 1; i >= 0; i--) {
      const msg = msgs[i];
      if (msg.role !== "assistant" || !msg.tokens) continue;
      const contextTokens = getContextTokens(msg.tokens);
      if (contextTokens <= 0) continue;
      const provider = providers.providers.find((p) => p.id === msg.providerID);
      const model = provider?.models[msg.modelID ?? ""];
      const limit = model?.limit?.context;
      if (!limit) return { messageID: msg.id, contextTokens, limit: null, remaining: null };
      return {
        messageID: msg.id,
        contextTokens,
        limit,
        remaining: Math.max(0, limit - contextTokens),
      };
    }
    return null;
  });

  createEffect(() => {
    const settings = multiAgentSettings();
    const usage = multiAgentTokenUsage();
    const sid = sessionId();
    if (!sid || !usage || usage.remaining === null) return;
    if (!multiAgentEnabled() || !settings.autoDisableOnLowTokens) return;
    if (usage.remaining > settings.lowTokenRemainingThreshold) return;

    const key = `${sid}:${usage.messageID}:${settings.lowTokenRemainingThreshold}`;
    if (autoDisabledTokenGuard.key === key) return;
    autoDisabledTokenGuard.key = key;

    setMultiAgentEnabled(false);
    setSessionFollowupAutoSend(sid, false);
    setFollowupAutoPending(false);
    showToast(
      `剩余上下文 token 约 ${usage.remaining.toLocaleString()}，已自动退出多 Agent 协同。`,
      5000,
      "hint",
    );
  });

  // Includes optimistic message if present and not yet in sync
  const messages = createMemo(() => {
    const syncMsgs = syncMessages();
    if (syncMsgs.length === 0 && !optimisticMessage()) return syncMsgs;

    // Add optimistic message if it exists and isn't already in sync
    const opt = optimisticMessage();
    if (opt) {
      // Check if the pending user message text matches any message in sync
      const pendingText = pendingUserMessageText()?.trim();
      if (pendingText) {
        const alreadyInSync = syncMsgs.some((m) => {
          if (m.role !== "user") return false;
          // Check all text parts for a match
          return m.parts
            .filter((p) => p.type === "text")
            .some(
              (p) =>
                (p as { text?: string }).text?.trim() === pendingText,
            );
        });
        if (!alreadyInSync) {
          return [...syncMsgs, opt];
        }
      }
    }
    return syncMsgs;
  });
  let inputRef: HTMLTextAreaElement | undefined;
  let slashPopoverRef: HTMLDivElement | undefined;
  let fileInputRef: HTMLInputElement | undefined;

  // Get session from sync context - reactive, automatically updated via SSE
  const session = createMemo(() => {
    const id = params.id;
    if (!id) return null;
    return sync.session.get(id) ?? null;
  });

  // Slash commands — computed so state-dependent commands update reactively
  const baseSlashCommands = createMemo<Command[]>(() => {
    const id = sessionId();
    const sess = session();
    const msgs = syncMessages();
    const hasMessages = msgs.length > 0;
    const isProcessing = processing();
    const lastUserMsg = getNthLastUserMsg(msgs, 1);

    const commands: Command[] = [
      {
        id: "session.new",
        title: "新建会话",
        description: "创建新的对话会话",
        slash: "new",
        onSelect: async () => {
          if (creatingSession()) return;
          console.log("[Command] New session - creating...");
          setCreatingSession(true);
          try {
            const res = await createRootSession(client, {
              source: "session.command.new",
              scope: directory,
            });
            const data = res.data;
            if (!data) {
              const msg = formatStartError((res as { error?: unknown }).error);
              showToast(`创建会话失败：${msg}`);
              return;
            }
            console.log("[Command] Created session:", data.id);
            navigate(`/${dirSlug()}/session/${data.id}`);
          } catch (err) {
            showToast(`创建会话失败：${formatStartError(err)}`);
          } finally {
            setCreatingSession(false);
          }
        },
      },
      {
        id: "settings.open",
        title: "设置",
        description: "打开设置页面",
        slash: "settings",
        onSelect: () => {
          console.log("[Command] Settings");
          navigate(`/${dirSlug()}/settings`);
        },
      },
      {
        id: "provider.connect",
        title: "模型配置",
        description: "添加或启用内网模型接口",
        slash: "connect",
        onSelect: () => {
          console.log("[Command] Connect");
          navigate(`/${dirSlug()}/settings`);
        },
      },
      {
        id: "model.choose",
        title: "选择模型",
        description: "选择本次会话使用的模型",
        slash: "model",
        onSelect: () => {
          setShowModelPicker(true);
        },
      },
      {
        id: "agent.choose",
        title: "选择智能体",
        description: "选择本次会话使用的智能体",
        slash: "agent",
        onSelect: () => {
          setShowAgentPicker(true);
        },
      },
      {
        id: "skill.choose",
        title: "选择 Skills",
        description: "为本次会话临时选择多个 Skills",
        slash: "skill",
        onSelect: () => {
          setSkillPickerMode("command");
          setSkillPickerFilter("");
          setShowSkillPicker(true);
        },
      },
      {
        id: "prompt.pick",
        title: "插入已保存提示词",
        description: "把保存的提示词插入输入框",
        slash: "prompt",
        onSelect: () => {
          setPromptPickerFilter("");
          setShowPromptPicker(true);
        },
      },
      {
        id: "terminal.toggle",
        title: "切换终端",
        description: "打开或关闭终端面板",
        slash: "terminal",
        onSelect: () => {
          terminal.toggle(directory);
        },
      },
      {
        id: "session.fork",
        title: "分叉会话",
        description: "从之前的消息分出新会话",
        slash: "fork",
        onSelect: () => {
          if (!sessionId() || forkPickerItems().length === 0) return;
          setShowForkPicker(true);
        },
      },
    ];

    if (variantItems().length > 0) {
      commands.push({
        id: "model.variant",
        title: "选择模型变体",
        description: "选择模型变体，例如快速模式",
        slash: "variant",
        onSelect: () => {
          setShowVariantPicker(true);
        },
      });
    }

    // /compact — requires a session with messages and a selected model
    if (id && hasMessages && !isProcessing && sessionModel()) {
      commands.push({
        id: "session.compact",
        title: "精简会话",
        description: "总结当前对话，释放上下文空间",
        slash: "compact",
        onSelect: async () => {
          if (!id) return;
          const model = sessionModel();
          if (!model) {
            showToast("精简会话前请先选择模型");
            return;
          }
          showToast("正在精简会话...", 10000);
          try {
            await client.session.summarize({
              sessionID: id,
              providerID: model.providerID,
              modelID: model.modelID,
            });
            showToast("会话已精简");
          } catch (err) {
            showToast(`精简会话失败：${formatStartError(err)}`);
          }
        },
      });
    }

    // /share — requires an active session, not already shared, and sharing not disabled.
    // Project config overrides global for conflicting keys (merge semantics).
    // Default to disabled while config is loading or errored to avoid showing commands prematurely.
    const effectiveShare = appConfig.project.share ?? appConfig.global.share
    const shareDisabled = appConfig.loading() || !!appConfig.error() || effectiveShare === "disabled"
    if (id && !sess?.share?.url && !shareDisabled) {
      commands.push({
        id: "session.share",
        title: "分享会话",
        description: "生成可分享链接并复制到剪贴板",
        slash: "share",
        onSelect: async () => {
          if (!id) return;
          try {
            const res = await client.session.share({ sessionID: id });
            const url = res.data?.share?.url;
            if (!url) {
              showToast("分享会话失败：未返回分享链接");
              return;
            }
            try {
              await navigator.clipboard.writeText(url);
              showToast("分享链接已复制到剪贴板");
            } catch {
              showToast(`分享链接：${url}`, 8000);
            }
            refetchSession();
          } catch (err) {
            showToast(`分享会话失败：${formatStartError(err)}`);
          }
        },
      });
    }

    // /share — already shared: copy existing link
    if (id && sess?.share?.url && !shareDisabled) {
      commands.push({
        id: "session.share",
        title: "复制分享链接",
        description: "把现有分享链接复制到剪贴板",
        slash: "share",
        onSelect: async () => {
          const url = sess!.share!.url;
          try {
            await navigator.clipboard.writeText(url);
            showToast("分享链接已复制到剪贴板");
          } catch {
            showToast(`分享链接：${url}`, 8000);
          }
        },
      });
    }

    // /unshare — only when session is already shared
    if (id && sess?.share?.url && !shareDisabled) {
      commands.push({
        id: "session.unshare",
        title: "取消分享会话",
        description: "移除分享链接并恢复为私有会话",
        slash: "unshare",
        onSelect: async () => {
          if (!id) return;
          try {
            await client.session.unshare({ sessionID: id });
            showToast("已取消分享会话");
            refetchSession();
          } catch (err) {
            showToast(`取消分享失败：${formatStartError(err)}`);
          }
        },
      });
    }

    // /undo — requires a session with at least one user message
    // Allowed during processing so abort-then-revert flow works
    // Supports `/undo` (last turn) and `/undo N` (Nth-from-last turn)
    if (id && lastUserMsg) {
      commands.push({
        id: "session.undo",
        title: "撤销消息",
        description: "回退上一条用户消息（支持 /undo N 一次撤销多轮）",
        slash: "undo",
        onSelect: async () => {
          await undoTurns(1);
        },
      });
    }

    // /redo — only when session is in a reverted state
    if (id && sess?.revert?.messageID) {
      commands.push({
        id: "session.redo",
        title: "恢复消息",
        description: "恢复之前撤销的消息",
        slash: "redo",
        onSelect: async () => {
          if (!id) return;
          try {
            await client.session.unrevert({ sessionID: id });
            setInput("");
            showToast("消息已恢复");
            refetchSession();
          } catch (err) {
            showToast(`恢复消息失败：${formatStartError(err)}`);
          }
        },
      });
    }

    return commands;
  });

  // Undo N user turns — finds the Nth-from-last user message and reverts to it.
  // The backend accepts any messageID, so reverting to an earlier message
  // implicitly removes everything after it.
  async function undoTurns(count: number) {
    const id = sessionId();
    if (!id) {
      showToast("当前没有可撤销的活动会话");
      return;
    }
    const msgs = syncMessages();
    const target = getNthLastUserMsg(msgs, count);
    if (!target) {
      const total = msgs.filter((m) => m.role === "user").length;
      showToast(count === 1 ? "没有可撤销的用户消息" : `当前最多只能撤销 ${total} 条用户消息`);
      return;
    }
    try {
      // If processing, abort first (clears pendingQuestion too)
      if (processing()) {
        await handleAbort();
      }
      await client.session.revert({
        sessionID: id,
        messageID: target.id,
      });
      // Restore the reverted message text into the input field
      const textPart = target.parts.find((p) => p.type === "text") as
        | { type: "text"; text?: string }
        | undefined;
      if (textPart?.text && inputRef) {
        applyInputAndAutogrow(inputRef, textPart.text);
      }
      showToast(count === 1 ? "已撤销 1 轮消息" : `已撤销 ${count} 轮消息`);
      refetchSession();
    } catch (err) {
      showToast(`撤销失败：${formatStartError(err)}`);
    }
  }

  // Filtered slash commands based on query
  const filteredSlashCommands = createMemo(() => {
    const cmds = baseSlashCommands();
    const q = slashQuery().toLowerCase();
    if (!q) return cmds;

    return cmds.filter(
      (c) =>
        c.slash?.toLowerCase().startsWith(q) ||
        c.title.toLowerCase().includes(q) ||
        c.description?.toLowerCase().includes(q),
    );
  });

  // Close slash popover on click outside
  function handleClickOutside(e: MouseEvent) {
    const target = e.target as Node;
    if (inputRef?.contains(target)) return;
    if (slashPopoverRef && !slashPopoverRef.contains(target)) {
      setShowSlashPopover(false);
    }
  }

  // Handle slash command selection
  function selectSlashCommand(cmd: Command) {
    console.log("[Session] Selecting command:", cmd.id);
    setInput("");
    setShowSlashPopover(false);
    setSlashQuery("");

    // Use setTimeout to ensure state updates before command runs
    setTimeout(() => {
      console.log("[Session] Executing command:", cmd.id);
      cmd.onSelect();
    }, 0);
  }

  function mentionAtCursor(value: string, cursor: number) {
    const before = value.slice(0, cursor);
    const skillMatch = before.match(/(^|\s)@skill:([^\s@]*)$/i);
    if (skillMatch) {
      const query = skillMatch[2] ?? "";
      const start = cursor - query.length - "@skill:".length;
      return { start, end: cursor, query, kind: "skill" as const };
    }
    const match = before.match(/(^|\s)@([^\s@]*)$/);
    if (!match) return null;
    const query = match[2] ?? "";
    const start = cursor - query.length - 1;
    return { start, end: cursor, query, kind: "file" as const };
  }

  function openFilePicker(mode: "attach" | "mention", filter = "") {
    setFilePickerMode(mode);
    setFilePickerFilter(filter);
    setShowFilePicker(true);
  }

  function inferSandboxId() {
    if (typeof window === "undefined") return "";
    return window.location.pathname.match(/\/sandbox\/([^/]+)/)?.[1] ?? "";
  }

  function selectFileReference(path: string) {
    addFileToContext(path);
    if (filePickerMode() !== "mention" || !fileMentionRange) return;

    const current = input();
    const before = current.slice(0, fileMentionRange.start);
    const after = current.slice(fileMentionRange.end);
    const next = `${before}@${path} ${after.replace(/^\s*/, "")}`;
    if (inputRef) {
      applyInputAndAutogrow(inputRef, next);
      requestAnimationFrame(() => {
        const cursor = before.length + path.length + 2;
        inputRef?.setSelectionRange(cursor, cursor);
        inputRef?.focus();
      });
    } else {
      setInput(next);
    }
    fileMentionRange = null;
  }

  function addSkillToContext(skill: MarketplaceSkill) {
    const key = `skill:${skill.id}`;
    const existing = skillContext().find((item) => item.key === key);
    if (existing) return;
    setSkillContext((prev) => [
      ...prev,
      {
        key,
        skillKey: skill.skill_key,
        title: skill.title || skill.skill_key,
        summary: skill.summary || "",
        content: skill.content_markdown || "",
        source: typeof skill.metadata?.source === "string" ? skill.metadata.source : skill.scope_type,
        relativeDir: typeof skill.metadata?.relative_dir === "string" ? skill.metadata.relative_dir : undefined,
        fileCount: typeof skill.metadata?.file_count === "number" ? skill.metadata.file_count : undefined,
        templateCount: typeof skill.metadata?.template_count === "number" ? skill.metadata.template_count : undefined,
        scriptCount: typeof skill.metadata?.script_count === "number" ? skill.metadata.script_count : undefined,
        assetCount: typeof skill.metadata?.asset_count === "number" ? skill.metadata.asset_count : undefined,
      },
    ]);
  }

  function removeSkillFromContext(key: string) {
    setSkillContext((prev) => prev.filter((item) => item.key !== key));
  }

  function selectSkillReference(skill: MarketplaceSkill) {
    addSkillToContext(skill);
    if (!skillMentionRange) return;
    const current = input();
    const before = current.slice(0, skillMentionRange.start);
    const after = current.slice(skillMentionRange.end);
    const marker = `@skill:${skill.skill_key}`;
    const next = `${before}${marker} ${after.replace(/^\s*/, "")}`;
    if (inputRef) {
      applyInputAndAutogrow(inputRef, next);
      requestAnimationFrame(() => {
        const cursor = before.length + marker.length + 1;
        inputRef?.setSelectionRange(cursor, cursor);
        inputRef?.focus();
      });
    } else {
      setInput(next);
    }
    skillMentionRange = null;
  }

  // Handle input changes to detect slash commands
  function handleInputChange(value: string) {
    setInput(value);

    // Detect `/prompt <search>` — auto-open prompt picker with filter
    const promptMatch = value.match(/^\/prompt\s+(.*)$/i);
    if (promptMatch) {
      setInput("");
      setShowSlashPopover(false);
      setSlashQuery("");
      setPromptPickerFilter(promptMatch[1].trim());
      setShowPromptPicker(true);
      return;
    }

    // Detect `/skill <search>` — open multi-select skill picker with filter.
    const skillMatch = value.match(/^\/skill\s+(.*)$/i);
    if (skillMatch) {
      setInput("");
      setShowSlashPopover(false);
      setSlashQuery("");
      setSkillPickerMode("command");
      setSkillPickerFilter(skillMatch[1].trim());
      setShowSkillPicker(true);
      return;
    }

    // Detect slash command pattern: /command (no spaces — popover only for partial commands)
    const slashMatch = value.match(/^\/(\S*)$/);
    if (slashMatch) {
      setSlashQuery(slashMatch[1]);
      setShowSlashPopover(true);
      setSlashIndex(0);
    } else {
      setShowSlashPopover(false);
      setSlashQuery("");
    }

    const cursor = inputRef?.selectionStart ?? value.length;
    const mention = mentionAtCursor(value, cursor);
    if (!mention) {
      if (filePickerMode() === "mention") setShowFilePicker(false);
      setShowSkillPicker(false);
      fileMentionRange = null;
      skillMentionRange = null;
      return;
    }

    if (mention.kind === "skill") {
      if (filePickerMode() === "mention") setShowFilePicker(false);
      fileMentionRange = null;
      skillMentionRange = { start: mention.start, end: mention.end };
      setSkillPickerMode("mention");
      setSkillPickerFilter(mention.query);
      setShowSkillPicker(true);
    } else {
      setShowSkillPicker(false);
      skillMentionRange = null;
      fileMentionRange = { start: mention.start, end: mention.end };
      openFilePicker("mention", mention.query);
    }
  }

  // Handle keyboard navigation in slash popover
  function handleInputKeyDown(e: KeyboardEvent) {
    if (!showSlashPopover()) return;

    const cmds = filteredSlashCommands();
    if (cmds.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSlashIndex((i) => (i + 1) % cmds.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSlashIndex((i) => (i - 1 + cmds.length) % cmds.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      const cmd = cmds[slashIndex()];
      if (cmd) {
        selectSlashCommand(cmd);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setShowSlashPopover(false);
      setSlashQuery("");
    }
  }

  onMount(() => {
    document.addEventListener("click", handleClickOutside);
  });

  onCleanup(() => {
    document.removeEventListener("click", handleClickOutside);
  });

  // Reset escape state when processing stops (prevents stale timestamps across processing windows)
  createEffect(() => {
    if (!processing()) {
      lastEsc.ts = 0;
    }
  });

  // Global keydown listener for double-Escape to abort
  function handleGlobalKeyDown(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    if (e.repeat) return; // Ignore held-key auto-repeat
    if (e.defaultPrevented) return; // Already handled by another component
    // Let dialogs/popovers handle their own Escape
    if (
      showSlashPopover() ||
      showModelPicker() ||
      showVariantPicker() ||
      showAgentPicker() ||
      showPromptPicker() ||
      showFilePicker() ||
      showSkillPicker() ||
      showForkPicker() ||
      showSavePrompt()
    ) return;
    if (!processing()) return;

    const now = Date.now();
    if (now - lastEsc.ts < 500) {
      e.preventDefault();
      lastEsc.ts = 0;
      hideToast();
      handleAbort();
      return;
    }
    lastEsc.ts = now;
    showToast("再次按 Esc 可停止当前任务", 1500, "hint");
  }

  onMount(() => {
    window.addEventListener("keydown", handleGlobalKeyDown);
  });

  onCleanup(() => {
    window.removeEventListener("keydown", handleGlobalKeyDown);
  });

  onMount(() => {
    command.register([
      {
        id: "model.variant.cycle",
        title: "Cycle Model Variant",
        description: "Switch to the next available model variant",
        keybind: "alt+v",
        global: true,
        onSelect: cycleVariant,
      },
    ]);

    onCleanup(() => {
      command.unregister(["model.variant.cycle"]);
    });
  });

  // Refetch is now just re-syncing
  const refetchSession = async () => {
    const id = params.id;
    if (id) await sync.session.sync(id);
  };

  // Clear stale localStorage key when sessions are loaded and ID is not found
  createEffect(() => {
    const id = params.id;
    if (!id) return;
    // loadingHistory() stays true when sync.session.sync() rejects,
    // so this effect only fires after a successful sync — not on transient failures.
    if (loadingHistory()) return;
    const found = sync.session.get(id);
    // Non-archived session exists — keep it
    if (found && !found.time?.archived) return;
    // For archived sessions: only treat as stale when it matches the stored last-session
    // (allows direct navigation to archived sessions from the sidebar)
    if (found?.time?.archived) {
      try {
        const dir = directory || base64Decode(params.dir);
        if (dir && typeof window !== "undefined") {
          const key = `opencode.lastSession.${dir}`;
          const stored = window.localStorage.getItem(key);
          if (stored === id) {
            window.localStorage.removeItem(key);
            navigate(`/${dirSlug()}/session`, { replace: true });
          }
        }
      } catch (err) {
        console.warn("[Session] localStorage error:", err);
      }
      return;
    }
    // Session not found at all: clear and redirect
    try {
      const dir = directory || base64Decode(params.dir);
      if (dir && typeof window !== "undefined") {
        const key = `opencode.lastSession.${dir}`;
        const stored = window.localStorage.getItem(key);
        if (stored === id) window.localStorage.removeItem(key);
      }
    } catch (err) {
      console.warn("[Session] localStorage error:", err);
    }
    navigate(`/${dirSlug()}/session`, { replace: true });
  });

  // Persist lastSession only after the session is confirmed to exist in sync
  createEffect(() => {
    const id = params.id;
    if (!id) return;
    if (loadingHistory()) return;
    const found = sync.session.get(id);
    if (!found || found.time?.archived) return;
    try {
      const dir = directory || base64Decode(params.dir);
      if (dir && typeof window !== "undefined") {
        window.localStorage.setItem(`opencode.lastSession.${dir}`, id);
      }
    } catch (err) {
      console.warn("[Session] Failed to persist last session:", err);
    }
  });

  createEffect(() => {
    const id = params.id;
    if (!id || !sync.ready) return;
    const messages = sync.messages(id);
    if (!messages.some((message) => message.parts.some(isLegacyFilePart))) return;
    void sanitizeLegacyFileParts(id);
  });

  // Start processing state - SSE events will handle updates and completion
  function startProcessing() {
    console.log("[Session] Starting processing, relying on SSE events");
    wasProcessing.value = true;
    setProcessing(true);
  }

  // Subscribe to events for status changes and session updates
  // Note: Message updates are handled by sync context, no need to manage here
  onMount(() => {
    const unsub = events.subscribe((event) => {
        const id = sessionId();
        if (!id) return;

        // Handle message part updates - clear optimistic message when user message is echoed
        if (event.type === "message.part.updated") {
          const part = event.properties.part as {
            sessionID: string;
            type: string;
            text?: string;
          };
          if (part.sessionID !== id) return;

          // Check if this is the backend echo of the user message we just sent
          const pendingText = pendingUserMessageText();
          if (
            pendingText &&
            part.type === "text" &&
            part.text?.trim() === pendingText.trim()
          ) {
            console.log(
              "[Session] User message echoed from server, clearing optimistic message",
            );
            setPendingUserMessageText(null);
            setOptimisticMessage(null);
          }
        }

        // Handle status changes
        if (event.type === "session.status") {
          const props = event.properties as {
            sessionID: string;
            status: { type: string };
          };
          if (props.sessionID === id && props.status.type === "idle") {
            console.log("[Session] Status idle");
            // Only clear optimistic message if no pending text or it was already matched
            if (!pendingUserMessageText()) {
              setOptimisticMessage(null);
            }
            setPendingUserMessageText(null);

            // Reset local processing tracker (notifications now handled globally in Layout)
            wasProcessing.value = false;
            setProcessing(false);
          } else if (props.sessionID === id) {
            wasProcessing.value = true;
            setProcessing(true);
          }
        }

        // Handle session updates
        if (event.type === "session.updated") {
          refetchSession();
        }
    });

    return unsub;
  });

  // Question tracking is now handled via the global events.pendingQuestions store
  // (seeded via HTTP and updated via SSE in EventProvider) combined with the
  // sessionQuestionRequest tree-walk memo defined above. This surfaces questions
  // from child/grandchild sessions automatically without per-session SSE subscriptions.

  async function handleQuestionReply(answers: string[][]) {
    const q = pendingQuestion();
    if (!q) return;

    try {
      // Use the question's own requestID — may belong to a child session
      await client.question.reply({ requestID: q.id, answers, directory });
      // Optimistically clear so the UI unblocks without waiting for SSE
      events.dismissQuestion(q.sessionID, q.id);
    } catch (e) {
      console.error("[Session] Failed to reply to question:", e);
    }
  }

  async function handleQuestionReject() {
    const q = pendingQuestion();
    if (!q) return;

    try {
      await client.question.reject({ requestID: q.id, directory });
      events.dismissQuestion(q.sessionID, q.id);
    } catch (e) {
      console.error("[Session] Failed to reject question:", e);
    }
  }

  async function handleAbort() {
    const id = sessionId();
    if (!id) return;

    try {
      console.log("[Session] Aborting session:", id);
      await client.session.abort({ sessionID: id, directory });
      setProcessing(false);
      // Only dismiss the question if it belongs to this session — aborting is
      // scoped to the current session and does not affect descendant sessions.
      const q = pendingQuestion();
      if (q && q.sessionID === id) events.dismissQuestion(q.sessionID, q.id);
    } catch (e) {
      console.error("[Session] Failed to abort session:", e);
    }
  }

  // Focus input on mount
  onMount(() => {
    inputRef?.focus();
  });

  function addFileToContext(path: string) {
    const key = `file:${path}`;
    const existing = fileContext().find((f) => f.key === key);
    if (existing) return;
    setFileContext((prev) => [...prev, { path, key }]);
  }

  function fileMentionsFromText(value: string): FileContext[] {
    const out: FileContext[] = [];
    const seen = new Set<string>();
    const pattern = /(?:^|\s)@(?!(?:skill:))([^\s@]+)/gi;
    for (const match of value.matchAll(pattern)) {
      const path = (match[1] || "").trim();
      if (!path || path.startsWith("http://") || path.startsWith("https://")) continue;
      const key = `file:${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ path, key });
    }
    return out;
  }

  function mergeFileContexts(base: FileContext[], extra: FileContext[]) {
    const seen = new Set<string>();
    const out: FileContext[] = [];
    for (const item of [...base, ...extra]) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      out.push(item);
    }
    return out;
  }

  function removeFileFromContext(key: string) {
    setFileContext((prev) => prev.filter((f) => f.key !== key));
  }

  const skillContextItems = createMemo<FileContext[]>(() =>
    skillContext().map((skill) => ({
      key: skill.key,
      path: `skill:${skill.title}`,
    })),
  );

  function addUpload(file: File) {
    setError(null); // Clear previous errors
    if (file.size > CHAT_UPLOAD_MAX_BYTES) {
      setError(
        `文件过大：${file.name}（${formatBytes(file.size)}）。单个文件最大 ${formatBytes(CHAT_UPLOAD_MAX_BYTES)}。`,
      );
      return;
    }
    const mime = file.type || "application/octet-stream";
    const attachment: ImageAttachment = {
      id: randomId(),
      name: file.name,
      mime,
      size: file.size,
      file,
      previewUrl: mime.startsWith("image/") ? URL.createObjectURL(file) : undefined,
    };
    setImageAttachments((prev) => [...prev, attachment]);
  }

  function removeUpload(id: string) {
    setImageAttachments((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  }

  function handleFileInputChange(e: Event) {
    const target = e.target as HTMLInputElement;
    const files = target.files;
    if (!files) return;
    for (const file of files) {
      addUpload(file);
    }
    target.value = ""; // Reset to allow re-selecting same file
  }

  // Handle paste events (Ctrl+V) to extract files from clipboard
  function handlePaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault(); // Prevent default paste behavior for files
          addUpload(file);
        }
      }
    }
  }

  // Drag & Drop state and handlers
  const [isDragging, setIsDragging] = createSignal(false);
  let dragCounter = 0; // Track nested drag events

  function handleDragEnter(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (inputBlocked()) return;
    // Only track drag events that include files
    if (!e.dataTransfer?.types.includes("Files")) return;
    dragCounter++;
    setIsDragging(true);
  }

  function handleDragLeave(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    // Only track drag events that include files (consistent with handleDragEnter)
    if (!e.dataTransfer?.types.includes("Files")) return;
    // Only decrement if counter is positive to prevent negative values
    if (dragCounter > 0) {
      dragCounter--;
    }
    if (dragCounter === 0) {
      setIsDragging(false);
    }
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (inputBlocked()) return;
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    dragCounter = 0;
    setIsDragging(false);

    if (inputBlocked()) return;

    const files = e.dataTransfer?.files;
    if (!files) return;

    for (const file of files) {
      addUpload(file);
    }
  }

  function optimisticUserMessage(text: string, sid: string) {
    return {
      id: randomId(),
      role: "user",
      parts: [
        {
          id: randomId(),
          sessionID: sid,
          messageID: "",
          type: "text",
          text,
        },
      ] as Part[],
    } satisfies DisplayMessage;
  }

  async function sendFollowupNow(id: string, source: "auto" | "manual" = "manual") {
    const dir = params.dir;
    const sid = sessionId();
    const busy = events.status[sid ?? ""]?.type;
    const autoAttempt = source === "auto";
    const fail = (message: string) => {
      setError(message);
    };
    const blockedMessage = pendingQuestion()
      ? "请先回复上方待处理的问题，再发送排队中的后续消息。"
      : "请先处理上方待确认的权限请求，再发送排队中的后续消息。";
    const autoBlockedMessage = pendingQuestion()
      ? "自动发送等待中：请先回复上方待处理的问题，再发送排队中的后续消息。"
      : "自动发送等待中：请先处理上方待确认的权限请求，再发送排队中的后续消息。";
    if (!sid || followupSending() || loading() || processing()) return false;
    if (busy === "busy" || busy === "retry") return false;
    if (inputBlocked()) {
      if (autoAttempt) {
        fail(autoBlockedMessage);
        return false;
      }
      fail(blockedMessage);
      return false;
    }
    const model = sessionModel();
    if (!model) {
      if (autoAttempt) {
        fail("自动发送等待中：请先选择一个模型，再发送排队中的后续消息。");
        return false;
      }
      fail("发送消息前请先选择模型。可以点击顶部的模型按钮进行切换。");
      return false;
    }
    if (!providers.connected.includes(model.providerID)) {
      if (autoAttempt) {
        fail(`自动发送等待中：提供商“${model.providerID}”尚未连接。`);
        return false;
      }
      fail(`提供商“${model.providerID}”尚未连接，请先在设置中完成配置。`);
      return false;
    }
    const item = followups().find((entry) => entry.id === id);
    if (!item) return false;
    setFollowupSending(id);
    if (followupAutoPaused() === id) setFollowupAutoPaused(undefined);
    setError(null);
    setPendingUserMessageText(item.text);
    setOptimisticMessage(optimisticUserMessage(item.text, sid));

    try {
      await sanitizeLegacyFileParts(sid);
      const variant = providers.variant.current(sid, model, providers.selectedAgent);
      const promptRes = await client.session.promptAsync({
        sessionID: sid,
        parts: [{ type: "text", text: item.text }],
        agent: providers.selectedAgent || "build",
        model,
        variant,
      });
      if ("error" in promptRes && promptRes.error) {
        if (hasOpenAIFilePartError(promptRes.error)) {
          await sanitizeLegacyFileParts(sid, { refetch: true });
        }
        throw new Error(formatStartError(promptRes.error));
      }
      const map = readFollowupMap(dir);
      const next = (map[sid] ?? []).filter((entry) => entry.id !== id);
      if (next.length === 0) delete map[sid];
      if (next.length > 0) map[sid] = next;
      writeFollowupMap(map, dir);
      if (sessionId() === sid) setFollowups(next);
      startProcessing();
      return true;
    } catch (err) {
      if (hasOpenAIFilePartError(err)) {
        await sanitizeLegacyFileParts(sid, { refetch: true });
      }
      const autoEnabled = followupAutoSend();
      setPendingUserMessageText(null);
      setOptimisticMessage(null);
      if (autoEnabled) setFollowupAutoPaused(id);
      const reason = err instanceof Error ? err.message : String(err);
      if (autoAttempt) {
        fail(`自动发送已暂停：排队后续消息发送失败，原因：${reason}`);
        return false;
      }
      if (autoEnabled) {
        fail(
          hasOpenAIFilePartError(err)
            ? "排队后续消息发送失败：检测到旧附件引用，已尝试自动修复会话，请重新发送。"
            : `排队后续消息发送失败：${reason}。为避免立即重试循环，已暂停自动发送。`,
        );
        return false;
      }
      fail(
        hasOpenAIFilePartError(err)
          ? "排队后续消息发送失败：检测到旧附件引用，已尝试自动修复会话，请重新发送。"
          : `排队后续消息发送失败：${reason}`,
      );
      return false;
    } finally {
      setFollowupSending(undefined);
    }
  }

  function editFollowup(id: string) {
    if (followupSending() === id) return;
    const item = followups().find((entry) => entry.id === id);
    if (!item || !inputRef) return;
    applyInputAndAutogrow(inputRef, item.text);
    removeFollowup(id);
  }

  async function sendMessage(e?: SubmitEvent | Event) {
    e?.preventDefault();
    const text = input().trim();

    // Intercept `/undo N` — revert N user turns at once (explicit submit only)
    const undoMatch = text.match(/^\/undo\s+(\d+)$/i);
    if (undoMatch) {
      const n = parseInt(undoMatch[1], 10);
      if (n > 0) {
        setInput("");
        undoTurns(n);
        return;
      }
    }

    const files = mergeFileContexts(fileContext(), fileMentionsFromText(text));
    const skills = skillContext();
    const images = imageAttachments();
    if (!text && files.length === 0 && skills.length === 0 && images.length === 0) return;
    if (loading() || !!followupSending()) return;
    if (inputBlocked()) {
      setError(
        pendingQuestion()
          ? "请先回复上方待处理的问题，再发送下一条消息。"
          : "请先处理上方待确认的权限请求，再发送下一条消息。",
      );
      return;
    }

    if (processing() && text && files.length === 0 && skills.length === 0 && images.length === 0) {
      const queued = multiAgentEnabled()
        ? queueMultiAgentPipeline(text)
        : queueFollowup(text);
      if (!queued) return;
      setError(null);
      setInput("");
      setDragHeight(0);
      if (inputRef) inputRef.style.height = "";
      drafts.delete(draftKey(params.dir, sessionId()));
      return;
    }

    // Require explicit model selection to avoid OpenCode auto-selecting a broken provider
    const model = sessionModel();
    if (!model) {
      setError(
        "发送消息前请先选择模型。可以点击顶部的模型按钮进行切换。",
      );
      return;
    }

    // Check if the selected model's provider is connected
    if (!providers.connected.includes(model.providerID)) {
      setError(
        `提供商“${model.providerID}”尚未连接，请先在设置中完成配置。`,
      );
      return;
    }

    setError(null);
    setLoading(true);
    setInput("");
    setDragHeight(0); // Reset manual resize after sending
    if (inputRef) inputRef.style.height = ""; // Reset textarea to default height
    setFileContext([]); // Clear file context after sending
    setSkillContext([]); // Clear skill context after sending
    setImageAttachments([]); // Clear image attachments after sending

    // Clear saved draft for this session since the message was sent
    drafts.delete(draftKey(params.dir, sessionId()));

    const needsSession = !sessionId();
    const restoreComposer = () => {
      setPendingUserMessageText(null);
      setOptimisticMessage(null);
      setInput(text);
      setFileContext(files);
      setSkillContext(skills);
      setImageAttachments(images);
      if (inputRef) applyInputAndAutogrow(inputRef, text);
    };
    let createdID: string | undefined;
    try {
      let id = sessionId();

      if (!id) {
        console.log("[Session] Creating new session...");
        const res = await createRootSession(client, {
          source: "session.send.createIfMissing",
          scope: directory,
        });
        const data = res.data;
        console.log("[Session] Create response:", data);
        if (!data) {
          restoreComposer();
          setError("创建会话失败：服务端没有返回会话数据。");
          return;
        }

        id = data.id;
        createdID = id;
        setSessionId(id);
        navigate(`/${dirSlug()}/session/${id}`, { replace: true });
        // Store the model for the new session
        providers.setSessionModel(id, model);
      }

      await sanitizeLegacyFileParts(id);

      const uploadedFiles: UploadedAttachment[] = [];
      const uploadDirectory = directory || "";
      for (const img of images) {
        const saved = img.file
          ? await uploadWorkspaceFile(url, uploadDirectory, img.file)
          : img.dataUrl
            ? await uploadAttachment(url, {
                directory: uploadDirectory,
                filename: img.name,
                mime: img.mime || "application/octet-stream",
                dataUrl: img.dataUrl,
              })
            : null;
        if (!saved) {
          throw new Error(`无法将上传文件保存到当前工作区：${img.name}`);
        }
        uploadedFiles.push(saved);
      }

      const uploadNote =
        uploadedFiles.length > 0
          ? `\n\n已将上传文件保存到当前工作区。后续读取、检索、转换、解析或引用文件时，请优先使用这些路径，并按文件类型选择读取方式：\n${uploadedFiles
              .map((file) => `- ${file.relativePath} (${file.path})\n  类型：${file.mime || "application/octet-stream"}\n  处理建议：${fileReadHint(file)}`)
              .join("\n")}`
          : "";

      const fileContextNote =
        files.length > 0
          ? `\n\n本次消息引用了以下工作区文件。请通过路径读取这些文件内容，不要假设文件内容已经完整出现在消息正文中：\n${files
              .map((file) => {
                const dir = directory || "";
                const absolute = file.path.startsWith("/")
                  ? file.path
                  : `${dir.replace(/\/$/, "")}/${file.path.replace(/^\//, "")}`;
                return `- ${file.path} (${absolute})`;
              })
              .join("\n")}`
          : "";

      const skillNote =
        skills.length > 0
          ? `\n\n本次消息临时引用了以下 Skills，请按这些技能说明执行；这些引用只对本次消息生效：\n${skills
              .map((skill) => {
                const summary = skill.summary ? `\n简介：${skill.summary}` : "";
                const content = skill.content ? `\n内容：\n${skill.content}` : "";
                const source = skill.source === "manual_builtin" || skill.source === "system" ? "系统内置" : "用户/工作区"
                const packageRoot =
                  skill.source === "manual_builtin" && skill.relativeDir
                    ? `config/opencode/skills/manual/host/${skill.relativeDir}`
                    : `config/opencode/skills/agentserver/${skill.skillKey}`
                const counts = [
                  skill.fileCount ? `${skill.fileCount} 个文件` : "",
                  skill.templateCount ? `${skill.templateCount} 个模板` : "",
                  skill.scriptCount ? `${skill.scriptCount} 个脚本` : "",
                  skill.assetCount ? `${skill.assetCount} 个资源` : "",
                ].filter(Boolean).join(" / ")
                const packageHint = `\n来源：${source}\n完整包根目录：${packageRoot}\n入口文件：${packageRoot}/SKILL.md${counts ? `\n包内容：${counts}` : ""}\n使用规则：先读取 SKILL.md，再检查同级 scripts/templates/assets/references/examples 等目录，不要只根据说明文档判断资源缺失。`
                return `\n---\nSkill: ${skill.title}\n引用：@skill:${skill.skillKey}${summary}${packageHint}${content}\n---`;
              })
              .join("\n")}`
          : "";

      const userRequestWithContext = `${text || "（已附带文件）"}${fileContextNote}${uploadNote}${skillNote}`;
      const multiAgentPipeline = multiAgentEnabled()
        ? buildAntcodeMultiAgentPipeline(userRequestWithContext)
        : undefined;
      const promptText = multiAgentPipeline?.initial ?? userRequestWithContext;

      // Track pending user message text to match backend echoes.
      setPendingUserMessageText(promptText);

      // Optimistic update - show the user's original request immediately.
      setOptimisticMessage(optimisticUserMessage(text || "（已附带文件）", id));

      // Current OpenCode backend accepts text parts for prompt input here.
      // Attachments are saved into the workspace and referenced by path so the
      // assistant can read/convert them with tools without breaking JSON parsing.
      const parts: { type: "text"; text: string }[] = [
        { type: "text", text: promptText },
      ];

      // Send message with agent and model
      console.log("[Session] Sending message to session:", id);
      const promptPayload: {
        sessionID: string;
        parts: typeof parts;
        agent: string;
        model?: { providerID: string; modelID: string };
        variant?: string;
      } = {
        sessionID: id,
        parts,
        agent: providers.selectedAgent || "build",
      };

      if (model) {
        promptPayload.model = model;
      }

      promptPayload.variant = providers.variant.current(id, model, providers.selectedAgent);

      const promptRes = await client.session.promptAsync(promptPayload);
      if ("error" in promptRes && promptRes.error) {
        if (hasOpenAIFilePartError(promptRes.error)) {
          await sanitizeLegacyFileParts(id, { refetch: true });
        }
        throw new Error(formatStartError(promptRes.error));
      }
      console.log("[Session] Prompt response:", promptRes);

      if (multiAgentPipeline) {
        appendMultiAgentFollowups(id, multiAgentPipeline.followups);
      }

      // Start processing - SSE events will handle updates and completion
      startProcessing();
    } catch (err) {
      if (createdID) {
        const cleaned = await client.session
          .delete({ sessionID: createdID })
          .catch((error) => ({ error }));
        if (cleaned && typeof cleaned === "object" && "error" in cleaned && cleaned.error) {
          console.warn("[Session] Failed to cleanup session after send error:", cleaned.error);
        }
        setSessionId(undefined);
        navigate(`/${dirSlug()}/session`, { replace: true });
      }
      restoreComposer();
      console.error("[Session] Error sending message:", err);
      const msg = needsSession
        ? "创建会话或发送消息失败"
        : "发送消息失败";
      setError(
        hasOpenAIFilePartError(err)
          ? `${msg}: 检测到旧附件引用，已尝试自动修复会话，请重新发送。`
          : `${msg}: ${formatStartError(err)}`,
      );
    } finally {
      setLoading(false);
    }
  }

  async function createSessionAndSendPrompt(text: string) {
    if (creatingSession()) return;
    const model = sessionModel();
    const err = startSessionError({
      loading: providers.loading,
      providerCount: providers.providers.length,
      model,
      connected: providers.connected,
    });
    if (err) {
      setError(err);
      return;
    }
    if (!model) return;
    setError(null);
    setCreatingSession(true);
    try {
      const created = await createAndSendPrompt({
        client,
        text,
        agent: providers.selectedAgent || "build",
        model,
        variant: providers.variant.current(undefined, model, providers.selectedAgent),
      });
      const sid = created.id;
      setSessionId(sid);
      providers.setSessionModel(sid, model);
      navigate(`/${dirSlug()}/session/${sid}`, { replace: true });
    } catch (err) {
      setError(`创建会话或发送已保存提示词失败：${formatStartError(err)}`);
    } finally {
      setCreatingSession(false);
    }
  }

  // Welcome screen component for when no session is selected
  function WelcomeScreen() {
    const savedPrompts = useSavedPrompts();
    const pendingStartError = createMemo(() => {
      const model = sessionModel();
      return startSessionError({
        loading: providers.loading,
        providerCount: providers.providers.length,
        model,
        connected: providers.connected,
      });
    });
    const welcomeError = createMemo(() => {
      const pending = pendingStartError();
      const current = error();
      if (current) return current;
      return pending;
    });

    return (
      <div
        class="flex flex-col h-full"
        style={{ background: "var(--background-stronger)" }}
      >
        <div class="flex flex-col items-center justify-center flex-1 text-center px-6">
          {/* AntCode Logo */}
          <div class="mb-8 select-none" aria-label="antcode">
            <div
              class="text-7xl font-semibold opacity-70"
              style={{
                color: "var(--text-strong)",
                "font-family": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
              }}
            >
              antcode
            </div>
          </div>

          <Show when={branding.enabled}>
            <div
              class="flex items-center justify-center gap-2 mb-8"
              style={{ color: "var(--text-weak)" }}
            >
              <span>Powered by</span>
              <Show
                when={branding.url}
                fallback={
                  <span class="font-medium" style={{ color: "var(--text-strong)" }}>
                    {branding.name}
                  </span>
                }
              >
                <a
                  href={branding.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="font-medium transition-opacity hover:opacity-80"
                  style={{ color: "var(--text-interactive-base)" }}
                >
                  {branding.name}
                </a>
              </Show>
            </div>
          </Show>

          {/* Action buttons */}
          <div class="flex flex-col gap-3 w-full max-w-xs">
            <Button
              onClick={async () => {
                if (creatingSession()) return;
                console.log(
                  "[Welcome] New Session clicked, directory:",
                  directory,
                  "dirSlug:",
                  dirSlug(),
                );
                if (!directory) {
                  console.error("[Welcome] No directory available");
                  return;
                }
                setCreatingSession(true);
                try {
                  console.log("[Welcome] Creating session...");
                  const res = await createRootSession(client, {
                    source: "session.welcome.createNewSession",
                    scope: directory,
                  });
                  const data = res.data;
                  console.log("[Welcome] Create response:", data);
                  if (!data) {
                    setError("创建会话失败：服务端没有返回会话数据。");
                    return;
                  }
                  const url = `/${dirSlug()}/session/${data.id}`;
                  console.log("[Welcome] Navigating to:", url);
                  navigate(url);
                } catch (e) {
                  console.error("[Welcome] Failed to create session:", e);
                  setError(`创建会话失败：${formatStartError(e)}`);
                } finally {
                  setCreatingSession(false);
                }
              }}
              variant="ghost"
              disabled={creatingSession()}
              class="w-full"
              size="sm"
            >
              <Plus class="w-4 h-4" />
              <span>新建会话</span>
            </Button>

            <Button
              onClick={() => navigate(`/${dirSlug()}/settings`)}
              variant="ghost"
              class="w-full"
              size="sm"
            >
              <Settings class="w-4 h-4" />
              <span>设置</span>
            </Button>
          </div>

          {/* Saved Prompts */}
          <Show when={savedPrompts.loading()}>
            <div class="mt-8 w-full max-w-2xl flex items-center gap-2" style={{ color: "var(--text-weak)" }}>
              <Spinner class="w-4 h-4" />
              <span class="text-sm">正在加载已保存提示词...</span>
            </div>
          </Show>

          <Show when={savedPrompts.error()}>
            <div class="mt-8 w-full max-w-2xl text-sm" style={{ color: "var(--interactive-critical)" }}>
              {savedPrompts.error()}
            </div>
          </Show>

          <Show when={!savedPrompts.error() && savedPrompts.saveError()}>
            <div class="mt-8 w-full max-w-2xl text-sm" style={{ color: "var(--interactive-critical)" }}>
              {savedPrompts.saveError()}
            </div>
          </Show>

          <Show when={!savedPrompts.loading() && !savedPrompts.error() && savedPrompts.prompts().length > 0}>
            <div class="mt-8 w-full max-w-2xl">
              <h3
                class="text-sm font-medium mb-3 text-left"
                style={{ color: "var(--text-weak)" }}
              >
                已保存提示词
              </h3>
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <For each={savedPrompts.prompts()}>
                  {(prompt) => (
                    <button
                      type="button"
                      onClick={() => createSessionAndSendPrompt(prompt.text)}
                      disabled={creatingSession()}
                      class="p-3 rounded-lg text-left transition-colors"
                      style={{
                        background: "var(--background-base)",
                        border: "1px solid var(--border-base)",
                        opacity: creatingSession() ? 0.6 : 1,
                        cursor: creatingSession() ? "not-allowed" : "pointer",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.borderColor = "var(--interactive-base)";
                        e.currentTarget.style.background = "var(--surface-inset)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.borderColor = "var(--border-base)";
                        e.currentTarget.style.background = "var(--background-base)";
                      }}
                    >
                      <div class="flex items-center gap-2">
                        <div
                          class="text-sm font-medium truncate"
                          style={{ color: "var(--text-strong)" }}
                        >
                          {prompt.title}
                        </div>
                        <span
                          class="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                          style={{
                            background: "var(--surface-inset)",
                            color: "var(--text-weak)",
                          }}
                        >
                          {prompt.scope === "project" ? "项目" : "全局"}
                        </span>
                      </div>
                      <div
                        class="text-xs mt-1 line-clamp-2"
                        style={{ color: "var(--text-weak)" }}
                      >
                        {prompt.text.length > 100
                          ? prompt.text.slice(0, 100) + "..."
                          : prompt.text}
                      </div>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={welcomeError()}>
            <div
              class="mt-4 px-4 py-2 rounded-lg text-sm max-w-2xl"
              role="status"
              aria-live="polite"
              aria-atomic="true"
              style={{
                background: "var(--status-danger-dim)",
                color: "var(--status-danger-text)",
              }}
            >
              {welcomeError()}
            </div>
          </Show>

          <p
            class="mt-10 text-sm"
            style={{ color: "var(--text-weak)", opacity: 0.7 }}
          >
            从侧边栏选择一个会话，或者直接开始新的会话
          </p>
        </div>
      </div>
    );
  }

  // Chat view component
  function ChatView() {
    // Re-focus main input when prompts are resolved
    let wasBlocked = false;
    createEffect(() => {
      const blocked = inputBlocked();
      if (wasBlocked && !blocked) {
        requestAnimationFrame(() => inputRef?.focus());
      }
      wasBlocked = blocked;
    });

    return (
      <div class="flex flex-col h-full min-h-0">
        <SessionHeader
          session={session()}
          modelLabel={modelLabel()}
          processing={processing()}
          reviewOpened={layout.review.opened()}
          onToggleReview={() => layout.review.toggle()}
          onToggleTerminal={() => terminal.toggle(directory)}
          instructionsActive={instructionsActive()}
          onOpenInstructions={() => navigate(`/${dirSlug()}/settings#instructions`)}
        />

        <div class="antcode-workbench flex-1 min-h-0 flex overflow-hidden">
          <div class="flex-1 min-w-0 flex flex-col overflow-hidden">
            <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
              <MessageTimeline
                messages={messages()}
                processing={
                  processing() &&
                  !pendingQuestion() &&
                  pendingPermissions().length === 0
                }
                loadingHistory={loadingHistory()}
              />

              <Show when={pendingQuestion()}>
                {(q) => (
                  <div
                    class="px-6 pb-4"
                    style={{ background: "var(--background-stronger)" }}
                  >
                    <QuestionPrompt
                      request={q()}
                      onReply={handleQuestionReply}
                      onReject={handleQuestionReject}
                      fromSubAgent={q().sessionID !== sessionId()}
                    />
                  </div>
                )}
              </Show>

              <Show when={pendingPermissions().length > 0}>
                <div
                  class="px-6 pb-4"
                  style={{ background: "var(--background-stronger)" }}
                >
                  <Show when={pendingPermissions().some((p) => p.sessionID !== sessionId())}>
                    <div
                      class="text-xs mb-2 px-1"
                      style={{ color: "var(--text-dimmed)" }}
                    >
                      来自子智能体的权限请求
                    </div>
                  </Show>
                  <PermissionPrompt
                    requests={pendingPermissions()}
                    onRespond={permission.respond}
                    onAutoAccept={permission.enableAutoAccept}
                    autoAcceptEnabled={permission.autoAcceptEnabled()}
                    currentSessionID={sessionId()}
                  />
                </div>
              </Show>
            </div>

            <div
              data-panel="chat"
              class="p-4"
              style={{
                background: "var(--background-base)",
                "border-top": "1px solid var(--border-base)",
              }}
            >
              <div class="relative w-full">
                <Show when={showSlashPopover() && filteredSlashCommands().length > 0}>
                  <div
                    ref={slashPopoverRef}
                    class="absolute bottom-full left-0 mb-2 w-80 max-h-96 rounded-lg shadow-lg z-20 flex flex-col"
                    style={{
                      background: "var(--background-base)",
                      border: "1px solid var(--border-base)",
                    }}
                  >
                    <div
                      class="px-3 py-2 text-xs font-medium sticky top-0"
                      style={{
                        color: "var(--text-weak)",
                        background: "var(--surface-inset)",
                        "border-bottom": "1px solid var(--border-base)",
                      }}
                    >
                      <span>命令</span>
                    </div>

                    <div
                      class="overflow-y-auto flex-1"
                      ref={(el) => {
                        createEffect(() => {
                          const idx = slashIndex();
                          const selected = el.querySelector(`[data-index="${idx}"]`);
                          if (selected) selected.scrollIntoView({ block: "nearest" });
                        });
                      }}
                    >
                      <For each={filteredSlashCommands()}>
                        {(cmd, idx) => {
                          const isSelected = () => idx() === slashIndex();
                          return (
                            <button
                              type="button"
                              data-index={idx()}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                selectSlashCommand(cmd);
                              }}
                              class="w-full px-3 py-2 text-left text-sm flex items-start gap-3 transition-colors"
                              style={{
                                background: isSelected()
                                  ? "rgba(147, 112, 219, 0.15)"
                                  : "transparent",
                                "border-left": isSelected()
                                  ? "2px solid rgb(147, 112, 219)"
                                  : "2px solid transparent",
                              }}
                              onMouseEnter={(e) => {
                                if (!isSelected()) e.currentTarget.style.background = "var(--surface-inset)";
                              }}
                              onMouseLeave={(e) => {
                                if (!isSelected()) e.currentTarget.style.background = "transparent";
                              }}
                            >
                              <Show when={cmd.slash}>
                                <span
                                  class="font-mono"
                                  style={{ color: "var(--text-interactive-base)" }}
                                >
                                  /{cmd.slash}
                                </span>
                              </Show>
                              <div class="flex-1">
                                <div
                                  class="font-medium"
                                  style={{ color: "var(--text-strong)" }}
                                >
                                  {cmd.title}
                                </div>
                                <Show when={cmd.description}>
                                  <div
                                    class="text-xs"
                                    style={{ color: "var(--text-weak)" }}
                                  >
                                    {cmd.description}
                                  </div>
                                </Show>
                              </div>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                </Show>

                <Show when={error()}>
                  <div
                    class="px-4 py-2 rounded-lg text-sm mb-2"
                    style={{
                      background: "var(--status-danger-dim)",
                      color: "var(--status-danger-text)",
                    }}
                  >
                    {error()}
                  </div>
                </Show>

                <form
                  onSubmit={sendMessage}
                  onDragEnter={handleDragEnter}
                  onDragLeave={handleDragLeave}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                  style={{ cursor: inputBlocked() ? "not-allowed" : "auto" }}
                >
                  <div
                    class="relative flex flex-col rounded-lg focus-within:ring-2 transition-all"
                    inert={inputBlocked() || undefined}
                    style={
                      {
                        background: "var(--background-base)",
                        border: isDragging()
                          ? "2px dashed var(--interactive-base)"
                          : "1px solid var(--border-base)",
                        "--tw-ring-color": "var(--interactive-base)",
                        opacity: inputBlocked() ? "0.5" : "1",
                      } as any
                    }
                  >
                    <ContextItems
                      items={fileContext()}
                      onRemove={removeFileFromContext}
                    />
                    <ContextItems
                      items={skillContextItems()}
                      onRemove={removeSkillFromContext}
                    />

                    <ImageAttachments
                      attachments={imageAttachments()}
                      onRemove={removeUpload}
                    />

                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      class="hidden"
                      onChange={handleFileInputChange}
                    />

                    <Show when={isDragging()}>
                      <div
                        class="absolute inset-0 flex items-center justify-center rounded-lg z-10 pointer-events-none"
                        style={{
                          background: "color-mix(in srgb, var(--interactive-base) 10%, transparent)",
                        }}
                      >
                        <span
                          class="text-sm font-medium"
                          style={{ color: "var(--text-interactive-base)" }}
                        >
                          将文件拖放到这里
                        </span>
                      </div>
                    </Show>

                    <ResizeHandle
                      direction="vertical"
                      edge="start"
                      size={dragHeight() || (inputRef?.offsetHeight ?? 48)}
                      min={48}
                      max={maxInputHeight()}
                      onResize={(h) => {
                        setDragHeight(h);
                        if (inputRef) inputRef.style.height = `${h}px`;
                      }}
                    />

                    <textarea
                      ref={inputRef}
                      value={input()}
                      disabled={inputBlocked()}
                      onPaste={handlePaste}
                      onInput={(e) => {
                        handleInputChange(e.currentTarget.value);
                        scheduleInputHeightClamp(e.currentTarget);
                      }}
                      onKeyDown={(e) => {
                        if (showSlashPopover()) {
                          handleInputKeyDown(e);
                          return;
                        }
                        if (e.key === "Tab" && !input().trim()) {
                          e.preventDefault();
                          const agents = providers.agents;
                          if (agents.length > 1) {
                            const currentIdx = agents.findIndex(
                              (a) => a.name === providers.selectedAgent,
                            );
                            const nextIdx = e.shiftKey
                              ? (currentIdx - 1 + agents.length) % agents.length
                              : (currentIdx + 1) % agents.length;
                            providers.setSelectedAgent(agents[nextIdx].name);
                          }
                          return;
                        }
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void sendMessage();
                        }
                      }}
                      placeholder={inputBlocked()
                        ? "请先处理上方提示后再继续..."
                        : "输入消息...（Tab 切换智能体，/ 打开命令）"}
                      rows={1}
                      class="w-full px-4 pt-3 pb-2 focus:outline-none resize-none bg-transparent"
                      style={{
                        color: "var(--text-base)",
                        "min-height": "48px",
                        "max-height": "max(200px, calc(100dvh - 200px))",
                        "overflow-y": "auto",
                      }}
                    />

                    <div class="flex items-center px-2 py-1">
                      <div class="flex items-center gap-1 shrink-0">
                        <Show when={input().trim()}>
                          <button
                            type="button"
                            onClick={() => {
                              if (savedPrompts.loading() || savedPrompts.error()) return;
                              const text = input().trim();
                              if (!text) return;
                              setSavePromptTitle(text.slice(0, 30));
                              setSavePromptBody(text);
                              setSavePromptScope(savedPrompts.canUseProjectScope() ? "project" : "global");
                              setShowSavePrompt(true);
                            }}
                            disabled={savedPrompts.loading() || !!savedPrompts.error()}
                            class="p-1.5 rounded transition-colors"
                            style={{ color: "var(--text-weak)" }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.background = "var(--surface-inset)";
                              e.currentTarget.style.color = "var(--text-strong)";
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.background = "transparent";
                              e.currentTarget.style.color = "var(--text-weak)";
                            }}
                            title={savedPrompts.loading() ? "已保存提示词仍在加载中" : "保存为提示词"}
                            aria-label="保存为提示词"
                          >
                            <Bookmark class="w-4 h-4" />
                          </button>
                        </Show>

                        <button
                          type="button"
                          onClick={() => fileInputRef?.click()}
                          class="p-1.5 rounded transition-colors"
                          style={{ color: "var(--text-weak)" }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.background = "var(--surface-inset)";
                            e.currentTarget.style.color = "var(--text-strong)";
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = "transparent";
                            e.currentTarget.style.color = "var(--text-weak)";
                          }}
                          title="上传图片、PDF 或文档"
                          aria-label="上传图片、PDF 或文档"
                        >
                          <Upload class="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => openFilePicker("attach")}
                          class="p-1.5 rounded transition-colors"
                          style={{ color: "var(--text-weak)" }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.background = "var(--surface-inset)";
                            e.currentTarget.style.color = "var(--text-strong)";
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = "transparent";
                            e.currentTarget.style.color = "var(--text-weak)";
                          }}
                          title="从项目中附加文件"
                          aria-label="从项目中附加文件"
                        >
                          <Paperclip class="w-4 h-4" />
                        </button>
                      </div>

                      <label
                        class="hidden md:inline-flex items-center gap-1.5 shrink-0 rounded px-2 py-1 text-xs font-medium select-none"
                        style={{
                          border: "1px solid var(--border-subtle)",
                          color: "var(--text-strong)",
                          background: "var(--surface-inset)",
                          cursor: "pointer",
                        }}
                        title="勾选后，普通输入会自动按 Planner、Coder、Reviewer、Tester、Runner 排队执行"
                      >
                        <input
                          type="checkbox"
                          class="h-3.5 w-3.5"
                          checked={multiAgentEnabled()}
                          onChange={(e) => setMultiAgentDefaultEnabled(e.currentTarget.checked)}
                          aria-label="启用多 Agent 协同"
                        />
                        <span>多 Agent 协同</span>
                      </label>

                      <div class="flex-1 min-w-0">
                        <SessionInfo
                          input={input}
                          hasInput={hasInputText}
                          loading={loading}
                          processing={processing}
                          sessionModel={sessionModel}
                          variantLabel={currentVariant}
                          canPickVariant={() => variantItems().length > 0}
                          onAbort={handleAbort}
                          onAgentClick={() => setShowAgentPicker(true)}
                          onModelClick={() => setShowModelPicker(true)}
                          onVariantClick={() => setShowVariantPicker(true)}
                        />
                      </div>

                      <button
                        type="button"
                        disabled={!hasInputText() || inputBlocked() || loading()}
                        onClick={() => {
                          void sendMessage();
                        }}
                        class="px-3 py-1.5 rounded transition-colors shrink-0 inline-flex items-center gap-1 text-sm font-medium"
                        style={{
                          background: hasInputText() && !inputBlocked() && !loading()
                            ? "var(--interactive-base)"
                            : "var(--surface-inset)",
                          color: hasInputText() && !inputBlocked() && !loading()
                            ? "var(--text-inverted)"
                            : "var(--text-disabled)",
                          cursor: hasInputText() && !inputBlocked() && !loading()
                            ? "pointer"
                            : "not-allowed",
                        }}
                        onMouseEnter={(e) => {
                          if (!hasInputText() || inputBlocked() || loading()) return;
                          e.currentTarget.style.opacity = "0.9";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.opacity = "1";
                        }}
                        title="发送消息"
                        aria-label="发送消息"
                      >
                        <SendHorizontal class="w-4 h-4" />
                        <span>发送</span>
                      </button>
                    </div>
                  </div>
                </form>

                <Show when={!!sessionId() && followups().length > 0}>
                  <FollowupDock
                    items={followups()}
                    sending={followupSending()}
                    autoSend={followupAutoSend()}
                    processing={processing()}
                    loading={loading()}
                    onToggleAutoSend={toggleFollowupAutoSend}
                    onSend={sendFollowupNow}
                    onEdit={editFollowup}
                    onDelete={removeFollowup}
                    onMoveUp={(id) => moveFollowup(id, -1)}
                    onMoveDown={(id) => moveFollowup(id, 1)}
                    onReorder={reorderFollowup}
                  />
                </Show>
              </div>
            </div>
          </div>

          <Show when={layout.review.opened() && !!sessionId()}>
            <ResizeHandle
              direction="horizontal"
              edge="start"
              size={layout.review.width()}
              min={260}
              max={560}
              onResize={(width) => layout.review.resize(width)}
              onCollapse={() => layout.review.close()}
              collapseThreshold={250}
            />
            <div
              class="antcode-explorer-pane antcode-explorer-pane-right shrink-0 h-full"
              style={{
                width: `${layout.review.width()}px`,
              }}
            >
              <ReviewPanel sessionId={sessionId()!} />
            </div>
          </Show>
        </div>

        {/* Model Picker Dialog */}
        <Show when={showModelPicker()}>
          <PickerDialog
            title="选择模型"
            placeholder="筛选模型..."
            emptyMessage="当前没有可用模型，请先在设置中启用模型接口。"
            collapsibleGroups
            items={providers.providers
              .filter((p) => providers.connected.includes(p.id))
              .flatMap((p) =>
                Object.values(p.models).map((m) => ({
                  id: `${p.id}:${m.id}`,
                  title: m.name || m.id,
                  description: `${p.id}/${m.id}`,
                  group: p.name || p.id,
                  groupKey: p.id,
                })),
              )}
            onSelect={(item) => {
              const parts = item.id.split(":");
              const providerID = parts[0];
              const modelID = parts.slice(1).join(":");
              const model = { providerID, modelID };
              // Store per-session and update global default
              const id = sessionId();
              if (id) providers.setSessionModel(id, model);
              providers.setSelectedModel(model);
            }}
            onClose={() => setShowModelPicker(false)}
          />
        </Show>

        <Show when={showVariantPicker() && variantItems().length > 0}>
          <PickerDialog
            title="选择思考程度"
            placeholder="筛选思考程度..."
            emptyMessage="当前模型没有可用的思考程度选项。"
            items={[
              {
                id: "__default__",
                title: "默认",
                description: configuredVariant()
                  ? `继承智能体默认思考程度（${configuredVariant()}）`
                  : "使用模型默认思考程度",
              },
              ...variantItems().map((name) => ({
                id: name,
                title: name,
                description: configuredVariant() === name ? "智能体默认思考程度" : undefined,
              })),
            ]}
            onSelect={(item) => {
              if (item.id === "__default__") {
                providers.variant.set(sessionId(), undefined);
                return;
              }
              providers.variant.set(sessionId(), item.id);
            }}
            onClose={() => setShowVariantPicker(false)}
          />
        </Show>

        {/* Agent Picker Dialog */}
        <Show when={showAgentPicker()}>
          <PickerDialog
            title="选择智能体"
            placeholder="筛选智能体..."
            emptyMessage="当前没有可用的智能体。"
            items={[
              {
                id: "__multi_agent__",
                title: "多 Agent 协同",
                description: multiAgentEnabled()
                  ? "已开启：Planner / Coder / Reviewer / Tester / Runner 自动协同"
                  : "已关闭：选择后开启自动协同流水线",
              },
              ...providers.agents.map((a) => ({
                id: a.name,
                title: a.name,
                description: `${a.mode} 模式`,
              })),
            ]}
            onSelect={(item) => {
              if (item.id === "__multi_agent__") {
                const next = !multiAgentEnabled();
                setMultiAgentDefaultEnabled(next);
                showToast(next ? "多 Agent 协同已开启" : "多 Agent 协同已关闭", 2200, "hint");
                return;
              }
              providers.setSelectedAgent(item.id);
            }}
            onClose={() => setShowAgentPicker(false)}
          />
        </Show>

        {/* Saved Prompt Picker Dialog */}
        <Show when={showPromptPicker()}>
          <PickerDialog
            title="插入已保存提示词"
            placeholder="筛选提示词..."
            emptyMessage={savedPrompts.loading() ? "正在加载已保存提示词..." : savedPrompts.error() || "暂无已保存提示词，可先到设置中添加。"}
            initialFilter={promptPickerFilter()}
            items={promptPickerItems()}
            onSelect={(item) => {
              const found = savedPrompts.prompts().find((p) => p.id === item.id);
              if (!found) return;
              if (inputRef) applyInputAndAutogrow(inputRef, found.text);
            }}
            onClose={() => setShowPromptPicker(false)}
          />
        </Show>

        {/* File Picker Dialog */}
        <Show when={showFilePicker()}>
          <FilePickerDialog
            title="附加文件"
            placeholder="搜索文件..."
            initialFilter={filePickerFilter()}
            requireFilterForKeyboardSelect={filePickerMode() === "mention"}
            keepOpenOnSelect={filePickerMode() === "attach"}
            selectedPaths={fileContext().map((item) => item.path)}
            onSelect={selectFileReference}
            onClose={() => {
              setShowFilePicker(false);
              fileMentionRange = null;
            }}
          />
        </Show>

        <Show when={showSkillPicker()}>
          <SkillPickerDialog
            sandboxId={inferSandboxId()}
            initialFilter={skillPickerFilter()}
            requireFilterForKeyboardSelect={skillPickerMode() === "mention"}
            multi={skillPickerMode() === "command"}
            selectedIds={skillContext().map((item) => item.key.replace(/^skill:/, ""))}
            onSelect={selectSkillReference}
            onSelectMany={(skills) => {
              for (const skill of skills) addSkillToContext(skill);
            }}
            onClose={() => {
              setShowSkillPicker(false);
              skillMentionRange = null;
            }}
          />
        </Show>

        {/* Fork Picker Dialog */}
        <Show when={showForkPicker()}>
          <PickerDialog
            title="从消息分叉"
            placeholder="搜索消息..."
            emptyMessage="当前会话里没有用户消息可供分叉。"
            items={forkPickerItems()}
            onSelect={(item) => {
              const id = sessionId();
              if (!id) return;
              setError(null);
              client.session
                .fork({ sessionID: id, messageID: item.id })
                .then((res) => {
                  if (!res.data) {
                    setError("分叉会话失败");
                    return;
                  }
                  setError(null);
                  const forkedId = res.data.id;
                  // Find the selected message text to restore in the new session's input
                  const msgs = sync.messages(id);
                  const selected = msgs.find((m) => m.info.id === item.id);
                  const restoredText = selected
                    ? textFromParts(selected.parts, "\n")
                    : "";
                  navigate(`/${dirSlug()}/session/${forkedId}`);
                  // Restore the message text into the new session's input after navigation
                  if (inputRef) {
                    requestAnimationFrame(() => {
                      applyInputAndAutogrow(inputRef!, restoredText);
                    });
                  }
                })
                .catch((err: unknown) => {
                  setError(
                    `分叉会话失败：${formatStartError(err)}`,
                  );
                });
            }}
            onClose={() => setShowForkPicker(false)}
          />
        </Show>

        {/* Save Prompt Dialog */}
        <Show when={showSavePrompt()}>
          <SavePromptDialog
            title={savePromptTitle}
            setTitle={setSavePromptTitle}
            scope={savePromptScope}
            setScope={setSavePromptScope}
            canUseProjectScope={savedPrompts.canUseProjectScope()}
            hasActiveProject={savedPrompts.hasActiveProject()}
            saveDisabled={savedPrompts.loading() || !!savedPrompts.error()}
            onSave={async () => {
              if (savedPrompts.loading() || savedPrompts.error()) return;
              const title = savePromptTitle().trim();
              const body = savePromptBody();
              if (!title || !body) return;
              const ok = await savedPrompts.add(title, body, savePromptScope());
              if (!ok) {
                showToast(savedPrompts.saveError() || "保存提示词失败，请重试。");
                return;
              }
              setShowSavePrompt(false);
              showToast("提示词已保存");
            }}
            onClose={() => setShowSavePrompt(false)}
          />
        </Show>

        {/* Unified toast — only one visible at a time */}
        <Show when={toastMessage()}>
          <div
            class="fixed bottom-20 left-1/2 -translate-x-1/2 z-[100] px-4 py-2 rounded-lg shadow-lg text-sm font-medium"
            role={toastVariant() === "error" ? "alert" : "status"}
            aria-live={toastVariant() === "error" ? "assertive" : "polite"}
            aria-atomic="true"
            style={toastVariant() === "hint"
              ? {
                  background: "var(--surface-inset)",
                  color: "var(--text-strong)",
                  border: "1px solid var(--border-base)",
                }
              : toastVariant() === "error"
                ? {
                    background: "var(--status-danger-dim)",
                    color: "var(--status-danger-text)",
                    border: "1px solid var(--status-danger-text)",
                  }
                : {
                    background: "var(--interactive-base)",
                    color: "white",
                  }}
          >
            {toastMessage()}
          </div>
        </Show>
      </div>
    );
  }

  // Use Show to reactively switch between welcome and chat views
  return (
    <Show when={sessionId()} fallback={<WelcomeScreen />}>
      <div class="flex h-full overflow-hidden">
        {/* Main chat area */}
        <div class="flex-1 min-w-0 flex flex-col">
          <ChatView />
        </div>
      </div>
    </Show>
  );
}

function SavePromptDialog(props: {
  title: () => string
  setTitle: (v: string) => void
  scope: () => PromptScope
  setScope: (v: PromptScope) => void
  canUseProjectScope: boolean
  hasActiveProject: boolean
  saveDisabled: boolean
  onSave: () => void | Promise<void>
  onClose: () => void
}) {
  const [container, setContainer] = createSignal<HTMLDivElement>();
  const [saving, setSaving] = createSignal(false);
  let titleRef: HTMLInputElement | undefined;

  async function handleSave() {
    if (saving()) return;
    if (!props.title().trim() || props.saveDisabled) return;
    setSaving(true);
    try {
      await props.onSave();
    } finally {
      setSaving(false);
    }
  }

  createEffect(() => {
    const el = container();
    if (!el) return;

    // Focus title input on open
    titleRef?.focus();

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        props.onClose();
        return;
      }
      if (e.key !== "Tab") return;

      const focusable = el!.querySelectorAll<HTMLElement>(
        'input, textarea, button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener("keydown", handleKey);
    onCleanup(() => document.removeEventListener("keydown", handleKey));
  });

  return (
    <Portal>
      <div
        class="fixed inset-0 z-[100] flex items-center justify-center"
        style={{ background: "rgba(0,0,0,0.5)" }}
        role="presentation"
      >
        <div
          ref={setContainer}
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-prompt-dialog-title"
          class="w-full max-w-sm rounded-lg shadow-xl overflow-hidden"
          style={{
            background: "var(--background-base)",
            border: "1px solid var(--border-base)",
          }}
        >
          <div
            class="px-4 py-3"
            style={{
              "border-bottom": "1px solid var(--border-base)",
            }}
          >
            <h2
              id="save-prompt-dialog-title"
              class="text-base font-medium"
              style={{ color: "var(--text-strong)" }}
            >
              保存为提示词
            </h2>
          </div>
          <div class="p-4 space-y-3">
            <div>
              <label
                class="block text-sm font-medium mb-1"
                style={{ color: "var(--text-base)" }}
              >
                标题
              </label>
              <input
                ref={titleRef}
                type="text"
                value={props.title()}
                onInput={(e) =>
                  props.setTitle(e.currentTarget.value)
                }
                placeholder="提示词标题"
                class="w-full px-3 py-2 rounded-md text-sm"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                  color: "var(--text-base)",
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSave();
                  }
                }}
              />
            </div>
            <p class="text-xs" style={{ color: "var(--text-weak)" }}>
              当前输入框里的内容会作为提示词正文保存。
            </p>
            <div>
              <label
                class="block text-xs font-medium mb-1"
                style={{ color: "var(--text-base)" }}
              >
                保存范围
              </label>
              <div class="flex gap-2" role="group" aria-label="Prompt scope">
                <button
                  type="button"
                  onClick={() => props.setScope("global")}
                  aria-pressed={props.scope() === "global"}
                  class="flex-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors"
                  style={{
                    background: props.scope() === "global" ? "var(--interactive-base)" : "var(--surface-inset)",
                    color: props.scope() === "global" ? "white" : "var(--text-base)",
                    border: props.scope() === "global" ? "1px solid var(--interactive-base)" : "1px solid var(--border-base)",
                  }}
                >
                  全局
                </button>
                <button
                  type="button"
                  onClick={() => props.setScope("project")}
                  disabled={!props.canUseProjectScope}
                  title={!props.canUseProjectScope ? "请先打开一个项目，才能使用项目级提示词。" : undefined}
                  aria-pressed={props.scope() === "project"}
                  class="flex-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    background: props.scope() === "project" ? "var(--interactive-base)" : "var(--surface-inset)",
                    color: props.scope() === "project" ? "white" : "var(--text-base)",
                    border: props.scope() === "project" ? "1px solid var(--interactive-base)" : "1px solid var(--border-base)",
                  }}
                >
                  项目
                </button>
              </div>
              <Show when={props.scope() === "project"}>
                <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>
                  {props.hasActiveProject
                    ? "项目范围只会保存到当前项目。"
                    : "项目范围会保存到你最近使用的项目。"}
                </p>
              </Show>
              <Show when={!props.canUseProjectScope}>
                <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>
                  请先打开一个项目，才能使用项目级提示词。
                </p>
              </Show>
            </div>
          </div>
          <div
            class="px-4 py-3 flex justify-end gap-2"
            style={{
              "border-top": "1px solid var(--border-base)",
            }}
          >
            <button
              type="button"
              onClick={props.onClose}
              class="px-4 py-2 text-sm font-medium rounded-md transition-colors"
              style={{
                background: "var(--surface-inset)",
                color: "var(--text-base)",
              }}
            >
              取消
            </button>
            <button
              type="button"
              disabled={!props.title().trim() || props.saveDisabled || saving()}
              onClick={() => void handleSave()}
              class="px-4 py-2 text-sm font-medium rounded-md transition-colors disabled:opacity-50"
              style={{
                background: "var(--interactive-base)",
                color: "white",
              }}
            >
              {saving() ? "保存中..." : "保存"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
