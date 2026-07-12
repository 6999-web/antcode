export interface MultiAgentSettings {
  enabled: boolean
  autoDisableOnLowTokens: boolean
  lowTokenRemainingThreshold: number
}

export const DEFAULT_MULTI_AGENT_SETTINGS: MultiAgentSettings = {
  enabled: true,
  autoDisableOnLowTokens: true,
  lowTokenRemainingThreshold: 12000,
}

const SETTINGS_PREFIX = "opencode.multi-agent.settings"
const LEGACY_ENABLED_PREFIX = "opencode.multi-agent.default"

export function multiAgentStorageScope(dir?: string) {
  return dir?.trim() || "global"
}

export function multiAgentSettingsStorageKey(dir?: string) {
  return `${SETTINGS_PREFIX}.${multiAgentStorageScope(dir)}`
}

function legacyEnabledStorageKey(dir?: string) {
  return `${LEGACY_ENABLED_PREFIX}.${multiAgentStorageScope(dir)}`
}

function normalizeThreshold(value: unknown) {
  const numeric = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_MULTI_AGENT_SETTINGS.lowTokenRemainingThreshold
  return Math.max(1000, Math.min(200000, Math.round(numeric)))
}

export function normalizeMultiAgentSettings(value: unknown): MultiAgentSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_MULTI_AGENT_SETTINGS }
  }
  const raw = value as Partial<MultiAgentSettings>
  return {
    enabled: raw.enabled !== false,
    autoDisableOnLowTokens: raw.autoDisableOnLowTokens !== false,
    lowTokenRemainingThreshold: normalizeThreshold(raw.lowTokenRemainingThreshold),
  }
}

export function readMultiAgentSettings(dir?: string): MultiAgentSettings {
  if (typeof window === "undefined") return { ...DEFAULT_MULTI_AGENT_SETTINGS }
  try {
    const raw = window.localStorage.getItem(multiAgentSettingsStorageKey(dir))
    if (raw) return normalizeMultiAgentSettings(JSON.parse(raw))

    const legacy = window.localStorage.getItem(legacyEnabledStorageKey(dir))
    if (legacy !== null) {
      return { ...DEFAULT_MULTI_AGENT_SETTINGS, enabled: legacy !== "false" }
    }
  } catch {
    return { ...DEFAULT_MULTI_AGENT_SETTINGS }
  }
  return { ...DEFAULT_MULTI_AGENT_SETTINGS }
}

export function writeMultiAgentSettings(dir: string | undefined, settings: MultiAgentSettings) {
  if (typeof window === "undefined") return
  const next = normalizeMultiAgentSettings(settings)
  window.localStorage.setItem(multiAgentSettingsStorageKey(dir), JSON.stringify(next))
  window.localStorage.setItem(legacyEnabledStorageKey(dir), next.enabled ? "true" : "false")
}

export function updateMultiAgentSettings(
  dir: string | undefined,
  patch: Partial<MultiAgentSettings>,
) {
  const next = normalizeMultiAgentSettings({ ...readMultiAgentSettings(dir), ...patch })
  writeMultiAgentSettings(dir, next)
  return next
}
