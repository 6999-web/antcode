import type {
  OpencodeClient,
  Session,
  SessionPromptAsyncData,
} from "../sdk/client";

type ModelKey = NonNullable<NonNullable<SessionPromptAsyncData["body"]>["model"]>;

interface StartSessionCheck {
  loading: boolean;
  providerCount: number;
  model: ModelKey | null;
  connected: string[];
}

export function formatStartError(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  if (typeof err === "number" || typeof err === "boolean" || typeof err === "bigint") {
    return String(err);
  }
  if (!err || typeof err !== "object") return "未知错误";

  const msg = (err as { message?: unknown }).message;
  if (typeof msg === "string" && msg.trim()) return msg;

  const nested = (err as { error?: unknown }).error;
  if (nested !== undefined) {
    const text = formatStartError(nested);
    if (text !== "未知错误") return text;
  }

  const detail = (err as { detail?: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) return detail;

  try {
    const json = JSON.stringify(err);
    if (json && json !== "{}") return json;
  } catch {
    return "未知错误";
  }

  return "未知错误";
}

export function startSessionError(args: StartSessionCheck) {
  if (args.loading) return "模型接口仍在加载，请稍后再试。";
  if (args.providerCount === 0) return "当前没有可用模型接口，请先到设置中添加。";
  if (!args.model) return "发送消息前请先选择模型。可以点击模型按钮切换。";
  if (!args.connected.includes(args.model.providerID)) {
    return `提供商“${args.model.providerID}”尚未连接，请先在设置中完成配置。`;
  }
  return null;
}

export async function createSessionWithPrompt(args: {
  client: OpencodeClient;
  text: string;
  agent: string;
  model: ModelKey;
  variant?: string;
  onCreated?: (session: Session) => void | Promise<void>;
}): Promise<Session> {
  const created = await args.client.session.create({});
  if (!created.data) {
    const text = formatStartError((created as { error?: unknown }).error);
    throw new Error(text === "未知错误" ? "创建会话失败：服务端没有返回会话数据。" : text);
  }
  try {
    const prompted = await args.client.session.promptAsync({
      sessionID: created.data.id,
      parts: [{ type: "text", text: args.text }],
      agent: args.agent,
      model: args.model,
      variant: args.variant,
    });
    if ("error" in prompted && prompted.error) {
      throw new Error(formatStartError(prompted.error));
    }
  } catch (err) {
    const cleaned = await args.client.session
      .delete({ sessionID: created.data.id })
      .catch((error) => ({ error }));
    if (cleaned && typeof cleaned === "object" && "error" in cleaned && cleaned.error) {
      console.warn("[session-start] Failed to cleanup session after prompt error:", cleaned.error);
    }
    throw new Error(formatStartError(err), { cause: err });
  }
  await args.onCreated?.(created.data);
  return created.data;
}
