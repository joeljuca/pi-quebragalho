/**
 * Quebra-Galho provider extension for pi coding agent
 *
 * Registers Quebra-Galho (https://www.quebragalho.dev) as a model provider with
 * dynamic model discovery. Models are fetched from the Quebra-Galho API whenever
 * pi refreshes the model list.
 *
 * @packageDocumentation
 */

import type { ExtensionAPI, ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import Debug from "debug";

const debug = Debug("pi-quebragalho");

/** Supported API formats for Quebra-Galho */
type ApiFormat = "openai-completions" | "openai-responses" | "anthropic-messages";

/** Allowed values for API format */
const API_FORMATS: readonly ApiFormat[] = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
];

/** pi thinking levels, in ascending order */
const THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * Effort levels assumed when the API doesn't publish any for a model: the union
 * of the official Quebra-Galho CLI's per-model fallback sets
 * (internal/modelregistry/effort.go), all of which Quebra-Galho documents as
 * accepted on every model.
 */
const DEFAULT_EFFORTS: readonly string[] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/** Configuration for the Quebra-Galho API */
interface QuebraGalhoConfig {
  /**
   * Base URL for the OpenAI-compatible API (default: reads from
   * QUEBRAGALHO_BASE_URL, falls back to https://api.quebragalho.dev/v1).
   * For `anthropic-messages` the `/v1` suffix is stripped automatically —
   * Quebra-Galho's Anthropic endpoint lives at the API root.
   */
  baseUrl?: string;
  /**
   * API key literal, `$ENV_VAR` reference, or leading `!command`, registered with pi
   * unresolved. Used only when `auth.json` has no `quebragalho` entry — a stored credential
   * always wins, matching pi's own precedence.
   */
  apiKey?: string;
  /**
   * Environment variable name for the API key fallback (default: QUEBRAGALHO_API_KEY).
   * Registered as a `$VAR` reference that pi resolves at request time.
   */
  apiKeyEnv?: string;
  /** API format to use (default: reads from QUEBRAGALHO_API_FORMAT, falls back to openai-completions) */
  apiFormat?: ApiFormat;
}

/** Per-1M-token pricing rates published by Quebra-Galho (as strings) */
interface QuebraGalhoPricing {
  currency?: string;
  input?: string;
  output?: string;
  cached_input?: string;
  /** Alias accepted by the official parser */
  input_cached?: string;
}

/** Model entry from GET /v1/models */
interface QuebraGalhoModel {
  id: string;
  display_name?: string | null;
  /** Context window in tokens; null when the spec isn't reported yet */
  context_length?: number | null;
  /** The plan's output cap for this model; null when not reported */
  max_output_tokens?: number | null;
  capabilities?: {
    tools?: boolean | null;
    vision?: boolean | null;
    reasoning?: boolean | null;
  } | null;
  /** Root-level reasoning flag, alongside capabilities.reasoning */
  reasoning?: boolean;
  /** Effort levels this model accepts, e.g. ["low", "high"] */
  reasoning_efforts?: string[];
  /** Alternative effort metadata, e.g. [{ "effort": "medium" }] */
  supported_reasoning_levels?: { effort?: string }[];
  pricing?: QuebraGalhoPricing | null;
  /** "chat" | "image" | "video" | "decision"; absent/null/"" are chat-usable */
  type?: string | null;
  [key: string]: unknown;
}

/** API response format for /v1/models */
interface ModelsResponse {
  data?: QuebraGalhoModel[];
}

// ProviderModelConfig is a chat|image|classifier union; thinkingLevelMap and
// compat only exist on the chat variant, so index into that one.
type ChatModelConfig = Extract<ProviderModelConfig, { reasoning: boolean }>;
type ThinkingLevelMap = NonNullable<ChatModelConfig["thinkingLevelMap"]>;

/**
 * OpenAI-compatibility settings for Quebra-Galho, verified against the docs at
 * quebragalho.dev. Without these, pi auto-detects compat from the baseUrl and
 * would send fields Quebra-Galho doesn't document (`store`, `developer` role,
 * `prompt_cache_retention`, `max_completion_tokens`).
 */
const QG_COMPAT: NonNullable<ChatModelConfig["compat"]> = {
  // Quebra-Galho's chat docs never mention `store` — don't send it.
  supportsStore: false,
  // Only system/user/assistant/tool roles are documented — no `developer`.
  supportsDeveloperRole: false,
  // The docs document `max_tokens` (their 400 code is `max_tokens_exceeds_cap`).
  maxTokensField: "max_tokens",
  // `prompt_cache_retention` isn't documented on Quebra-Galho; skipping it also
  // skips `prompt_cache_key`, which falls back to session/prompt-start detection.
  supportsLongCacheRetention: false,
  supportsReasoningEffort: true,
  // Quebra-Galho mirrors OpenAI usage fields; the official CLI always sends
  // stream_options.include_usage to keep streaming token accounting alive.
  supportsUsageInStreaming: true,
  supportsFinishReason: true,
  supportsStrictMode: false,
};

/** Default configuration */
const DEFAULT_CONFIG = {
  apiKeyEnv: "QUEBRAGALHO_API_KEY",
} as const;

const DEFAULT_BASE_URL = "https://api.quebragalho.dev/v1";

/** Parses a Quebra-Galho pricing string ("0.32") into a number; invalid/missing → undefined. */
function num(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Builds pi's thinking-level map for a Quebra-Galho model.
 *
 * Quebra-Galho publishes the effort levels a model accepts (`reasoning_efforts`
 * or `supported_reasoning_levels`); pi needs every level mapped explicitly:
 * `null` hides an unsupported level (pi clamps to the nearest supported one) and
 * `xhigh`/`max` are only offered when mapped to a concrete value. When the API
 * doesn't publish levels, the official CLI's fallback set is assumed.
 *
 * `off` is intentionally left unmapped: Quebra-Galho has no none/off effort, so
 * pi omits `reasoning_effort` entirely and the model applies its own default.
 */
function buildThinkingLevelMap(model: QuebraGalhoModel): ThinkingLevelMap {
  const published = [
    ...(model.reasoning_efforts ?? []),
    ...(model.supported_reasoning_levels ?? []).map((level) => level?.effort),
  ].filter((effort): effort is string => typeof effort === "string" && effort.length > 0);
  const supported = new Set(
    (published.length > 0 ? published : DEFAULT_EFFORTS).map((effort) => effort.toLowerCase()),
  );

  const map: ThinkingLevelMap = {};
  for (const level of THINKING_LEVELS) {
    map[level] = supported.has(level) ? level : null;
  }
  return map;
}

/**
 * Maps a Quebra-Galho catalog entry to pi's provider model shape.
 * Returns undefined for models pi can't chat with (image/video/decision) or
 * whose context window Quebra-Galho doesn't report.
 */
function toProviderModel(model: QuebraGalhoModel): ProviderModelConfig | undefined {
  // /v1/models also lists image, video and decision models; only chat-usable
  // entries (type absent, null, "" or "chat") belong in a provider catalog.
  const type = model.type;
  if (type !== undefined && type !== null && type !== "" && type !== "chat") {
    debug("skipping %s: type=%s", model.id, type);
    return undefined;
  }
  // Never invent a context window: pi needs the real number to keep
  // conversations inside the model's limits.
  if (typeof model.context_length !== "number" || model.context_length <= 0) {
    debug("skipping %s: context_length=%o", model.id, model.context_length);
    return undefined;
  }

  const contextWindow = model.context_length;
  const maxTokens =
    typeof model.max_output_tokens === "number" && model.max_output_tokens > 0
      ? model.max_output_tokens
      : contextWindow;
  const reasoning = model.capabilities?.reasoning === true || model.reasoning === true;

  // pi's cost rates are USD per million and its schema has no currency field,
  // so a BRL price would be silently read as USD. Only a complete USD price is
  // trusted; anything else (missing, partial, non-USD) is dropped and the model
  // is flagged instead.
  const pricing = model.pricing;
  const trusted = pricing != null && (pricing.currency == null || pricing.currency === "USD");
  const input = trusted ? num(pricing.input) : undefined;
  const output = trusted ? num(pricing.output) : undefined;
  const cacheRead = trusted ? num(pricing.cached_input ?? pricing.input_cached) : undefined;
  const hasUsablePrice = input != null && output != null && cacheRead != null;
  if (!hasUsablePrice) debug("model %s has no usable USD price: %o", model.id, pricing);

  return {
    id: model.id,
    name: model.display_name ?? model.id,
    reasoning,
    input: model.capabilities?.vision === true ? ["text", "image"] : ["text"],
    contextWindow,
    maxTokens,
    // Quebra-Galho publishes per-1M-token rates as strings and pi's cost rates
    // are per-million tokens too, so they map straight across. Flash-sale
    // (`offer`) discounts are not applied — the docs don't say whether the
    // published pricing already reflects them.
    // pi's schema requires four numbers and has no "unknown" encoding, so an
    // unusable price becomes zeros here — inert, never a claimed $0 price —
    // and the label is what tells the user not to trust it.
    cost: {
      input: input ?? 0,
      output: output ?? 0,
      cacheRead: cacheRead ?? 0,
      // QG publishes no cache-write price (pricing = input/output/cached_input only); cache writes are billed at the input rate
      cacheWrite: input ?? 0,
    },
    ...(hasUsablePrice ? {} : { label: "price: unknown" }),
    compat: QG_COMPAT,
    ...(reasoning ? { thinkingLevelMap: buildThinkingLevelMap(model) } : {}),
  };
}

/**
 * Validates and returns the API format from env var or config
 */
function resolveApiFormat(config?: ApiFormat): ApiFormat {
  // Config takes precedence
  if (config) {
    if (!API_FORMATS.includes(config)) {
      throw new Error(`Invalid apiFormat: "${config}". Must be one of: ${API_FORMATS.join(", ")}`);
    }
    return config;
  }

  // Fall back to env var
  const envValue = process.env.QUEBRAGALHO_API_FORMAT;

  if (envValue) {
    if (!API_FORMATS.includes(envValue as ApiFormat)) {
      throw new Error(
        `Invalid QUEBRAGALHO_API_FORMAT: "${envValue}". Must be one of: ${API_FORMATS.join(", ")}`,
      );
    }
    return envValue as ApiFormat;
  }

  // Default
  return "openai-completions";
}

/**
 * Creates the Quebra-Galho provider extension
 *
 * @param config - Optional configuration overrides
 * @returns Extension factory function for pi
 *
 * @example
 * ```typescript
 * import quebraGalhoProvider from "pi-quebragalho";
 *
 * // Default: openai-completions
 * export default quebraGalhoProvider();
 *
 * // Explicit format
 * export default quebraGalhoProvider({ apiFormat: "anthropic-messages" });
 * ```
 */
export function createQuebraGalhoExtension(config?: QuebraGalhoConfig) {
  const baseUrl = (config?.baseUrl ?? process.env.QUEBRAGALHO_BASE_URL ?? DEFAULT_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const apiKeyEnv = config?.apiKeyEnv ?? DEFAULT_CONFIG.apiKeyEnv;
  const apiFormat = resolveApiFormat(config?.apiFormat);

  // The Anthropic SDK appends /v1/messages to whatever base it's given, so the
  // anthropic-messages base must be the API root — otherwise pi would hit
  // /v1/v1/messages. The models fetch always uses the OpenAI-style /v1 base.
  const providerBaseUrl =
    apiFormat === "anthropic-messages" ? baseUrl.replace(/\/v1$/, "") : baseUrl;

  // What pi should use when auth.json has no `quebragalho` credential: an explicit key
  // wins over the environment reference. The value stays unresolved — pi resolves
  // $VAR / !command / literals itself and always prefers a stored credential, so the
  // extension never reads or resolves the key on its own.
  const apiKey = config?.apiKey || `$${apiKeyEnv}`;

  debug(
    "config: baseUrl=%s providerBaseUrl=%s apiFormat=%s apiKey=%s",
    baseUrl,
    providerBaseUrl,
    apiFormat,
    config?.apiKey ? "config" : `env:${apiKeyEnv}`,
  );

  return function quebraGalhoExtension(pi: ExtensionAPI): void {
    // Intercept /login quebragalho and show a notification
    // instead of launching the default OAuth flow
    pi.on("input", async (event, ctx) => {
      if (event.text === "/login quebragalho") {
        debug("/login quebragalho intercepted, showing API key notice");
        ctx.ui.notify(
          "Authentication is API key-only. Add a 'quebragalho' API key to auth.json " +
            "(or set the QUEBRAGALHO_API_KEY environment variable). " +
            "Get one at https://app.quebragalho.dev.",
          "info",
        );
        return { action: "handled" };
      }
      return { action: "continue" };
    });

    pi.registerProvider("quebragalho", {
      name: "Quebra-Galho",
      baseUrl: providerBaseUrl,
      apiKey,
      authHeader: true,
      api: apiFormat,

      async refreshModels(context) {
        const { signal, credential, allowNetwork, stored, publish } = context;
        // pi's ModelsStoreEntry types persisted catalogs as full Model objects;
        // applyExtension() fills api/provider/baseUrl back in when restoring.
        type StoredCatalog = NonNullable<typeof context.stored>["models"];

        // pi refreshes in two passes: a cache-restore pass before auth is resolved
        // (allowNetwork=false), then the network pass carrying the effective
        // credential — stored auth.json entry first, configured apiKey as fallback.
        // Passes that can't fetch hand back the persisted catalog: returning []
        // here would clear models pi already has and break restore at startup.
        const restored = stored ? [...stored.models] : [];

        if (!allowNetwork) {
          return restored;
        }

        const key = credential?.type === "api_key" ? credential.key : undefined;
        if (!key) {
          debug("pi resolved no API key, skipping model fetch");
          return restored;
        }

        const modelsUrl = `${baseUrl}/models`;
        debug("fetching models from %s", modelsUrl);

        const response = await fetch(modelsUrl, {
          signal,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${key}`,
          },
        });

        debug("response status: %d", response.status);

        if (!response.ok) {
          const errorText = await response.text().catch(() => "Unknown error");
          debug("error: %s", errorText);
          throw new Error(
            `Failed to fetch Quebra-Galho models: ${response.status} ${response.statusText}\n${errorText}`,
          );
        }

        const payload = (await response.json()) as ModelsResponse;

        if (!Array.isArray(payload.data)) {
          debug("invalid payload: %o", payload);
          throw new Error("Invalid response format: expected 'data' to be an array");
        }

        debug("received %d catalog entries", payload.data.length);

        const models: ProviderModelConfig[] = [];
        for (const model of payload.data) {
          const mapped = toProviderModel(model);
          if (mapped) {
            models.push(mapped);
          }
        }
        debug("mapped %d of %d models", models.length, payload.data.length);

        // Persist for the next offline pass (models-store.json).
        // SAFETY: pi types a persisted catalog as full Model objects; these are
        // ProviderModelConfig entries. The round-trip is safe because only this
        // refreshModels reads the entry back, and applyExtension() fills in
        // api/provider/baseUrl before the restored models reach pi.
        await publish({
          persist: { models: models as unknown as StoredCatalog, checkedAt: Date.now() },
        });

        return models;
      },
    });
  };
}

/**
 * Default extension factory
 *
 * Reads the API key from pi's `auth.json` (the `quebragalho` entry), falling back to
 * the `QUEBRAGALHO_API_KEY` environment variable.
 *
 * Other configuration comes from environment variables:
 * - `QUEBRAGALHO_API_KEY`: API key (fallback when `auth.json` has no `quebragalho` key)
 * - `QUEBRAGALHO_BASE_URL`: API endpoint URL (default: "https://api.quebragalho.dev/v1")
 * - `QUEBRAGALHO_API_FORMAT`: API format - "openai-completions", "openai-responses", or "anthropic-messages" (default: "openai-completions")
 */
export default createQuebraGalhoExtension();
