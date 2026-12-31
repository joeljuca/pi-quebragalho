import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQuebraGalhoExtension } from "./index";

const ENV_VARS = [
  "QUEBRAGALHO_API_KEY",
  "QUEBRAGALHO_BASE_URL",
  "QUEBRAGALHO_API_FORMAT",
  "MY_CUSTOM_KEY",
] as const;

let savedEnv: Record<string, string | undefined> = {};

function mockFetch(...responses: unknown[]) {
  const fn = vi.fn(async (_input: unknown, _init?: unknown) => {
    const next = responses.length > 1 ? responses.shift() : responses[0];
    return next instanceof Response ? next : new Response(JSON.stringify(next), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function mockPi() {
  const handlers = new Map<string, (event: any, ctx: any) => any>();
  return {
    on: vi.fn((event: string, handler: (event: any, ctx: any) => any) => {
      handlers.set(event, handler);
    }),
    registerProvider: vi.fn(),
    async dispatchInput(event: any, ctx: any) {
      return handlers.get("input")?.(event, ctx);
    },
  };
}

function mockCtx() {
  return { ui: { notify: vi.fn() } };
}

function refreshContext(overrides: Record<string, unknown> = {}) {
  return {
    signal: new AbortController().signal,
    allowNetwork: true,
    credential: { type: "api_key", key: "qg_test_key" },
    publish: vi.fn(async () => true),
    ...overrides,
  };
}

function storedEntry() {
  return {
    models: [
      {
        id: "stored-model",
        name: "Stored Model",
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1000,
        maxTokens: 100,
      },
    ],
    checkedAt: 1,
  };
}

/** A full, chat-usable Quebra-Galho catalog entry. */
function qgModel(overrides: Record<string, unknown> = {}) {
  return {
    id: "qg-model-1",
    display_name: "QG Model 1",
    context_length: 128000,
    max_output_tokens: 8192,
    capabilities: { tools: true, vision: false, reasoning: true },
    reasoning_efforts: ["low", "high"],
    pricing: { input: "0.32", output: "0.97", cached_input: "0.033" },
    type: "chat",
    ...overrides,
  };
}

/** Registers the extension against a mock pi and returns the provider config. */
function register(config?: Parameters<typeof createQuebraGalhoExtension>[0]) {
  const pi = mockPi();
  createQuebraGalhoExtension(config)(pi as never);
  expect(pi.registerProvider).toHaveBeenCalledTimes(1);
  const [id, provider] = pi.registerProvider.mock.calls[0] as [string, any];
  expect(id).toBe("quebragalho");
  return { pi, provider };
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_VARS.map((name) => [name, process.env[name]]));
  for (const name of ENV_VARS) delete process.env[name];
});

afterEach(() => {
  for (const name of ENV_VARS) {
    if (savedEnv[name] === undefined) delete process.env[name];
    else process.env[name] = savedEnv[name];
  }
  vi.unstubAllGlobals();
});

describe("createQuebraGalhoExtension", () => {
  it("returns a function", () => {
    expect(typeof createQuebraGalhoExtension()).toBe("function");
  });

  it("registers provider config with defaults", () => {
    const { provider } = register();
    expect(provider).toEqual(
      expect.objectContaining({
        name: "Quebra-Galho",
        baseUrl: "https://api.quebragalho.dev/v1",
        apiKey: "$QUEBRAGALHO_API_KEY",
        authHeader: true,
        api: "openai-completions",
      }),
    );
  });

  it("registers $VAR reference even when the env var is set", () => {
    process.env.QUEBRAGALHO_API_KEY = "qg_env_key";
    const { provider } = register();
    expect(provider.apiKey).toBe("$QUEBRAGALHO_API_KEY");
  });

  it("prefers config apiKey over apiKeyEnv", () => {
    const { provider } = register({ apiKey: "qg_literal_key" });
    expect(provider.apiKey).toBe("qg_literal_key");
  });

  it("passes !command values through unresolved", () => {
    const { provider } = register({ apiKey: "!get-token" });
    expect(provider.apiKey).toBe("!get-token");
  });

  it("registers a custom apiKeyEnv as its $VAR reference", () => {
    const { provider } = register({ apiKeyEnv: "MY_CUSTOM_KEY" });
    expect(provider.apiKey).toBe("$MY_CUSTOM_KEY");
  });

  it("reads QUEBRAGALHO_BASE_URL from env", () => {
    process.env.QUEBRAGALHO_BASE_URL = "https://proxy.example.com/v1/";
    const { provider } = register();
    expect(provider.baseUrl).toBe("https://proxy.example.com/v1");
  });

  it("config baseUrl overrides env", () => {
    process.env.QUEBRAGALHO_BASE_URL = "https://env.example.com/v1";
    const { provider } = register({ baseUrl: "https://config.example.com/v1" });
    expect(provider.baseUrl).toBe("https://config.example.com/v1");
  });

  it("reads QUEBRAGALHO_API_FORMAT from env", () => {
    process.env.QUEBRAGALHO_API_FORMAT = "openai-responses";
    const { provider } = register();
    expect(provider.api).toBe("openai-responses");
  });

  it("strips /v1 from the base for anthropic-messages", () => {
    const { provider } = register({ apiFormat: "anthropic-messages" });
    expect(provider.baseUrl).toBe("https://api.quebragalho.dev");
    expect(provider.api).toBe("anthropic-messages");
  });

  it("throws on an invalid config apiFormat", () => {
    expect(() => register({ apiFormat: "bogus" as never })).toThrow(/Invalid apiFormat/);
  });

  it("throws on an invalid env apiFormat", () => {
    process.env.QUEBRAGALHO_API_FORMAT = "bogus";
    expect(() => register()).toThrow(/Invalid QUEBRAGALHO_API_FORMAT/);
  });
});

describe("extension function", () => {
  it("registers an input listener", () => {
    const { pi } = register();
    expect(pi.on).toHaveBeenCalledWith("input", expect.any(Function));
  });

  it("intercepts /login quebragalho with an API key notice", async () => {
    const { pi } = register();
    const ctx = mockCtx();
    const result = await pi.dispatchInput({ text: "/login quebragalho" }, ctx);
    expect(result).toEqual({ action: "handled" });
    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    const message = ctx.ui.notify.mock.calls[0][0] as string;
    expect(message).toContain("auth.json");
    expect(message).toContain("API key");
  });

  it("continues for other input", async () => {
    const { pi } = register();
    const ctx = mockCtx();
    const result = await pi.dispatchInput({ text: "/help" }, ctx);
    expect(result).toEqual({ action: "continue" });
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });
});

describe("refreshModels", () => {
  it("fetches the models endpoint with the credential as a bearer token", async () => {
    const fetchMock = mockFetch({ data: [qgModel()] });
    const { provider } = register();
    const context = refreshContext();
    await provider.refreshModels(context as never);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe("https://api.quebragalho.dev/v1/models");
    expect(init.headers.Authorization).toBe("Bearer qg_test_key");
    expect(init.headers.Accept).toBe("application/json");
    expect(init.signal).toBe(context.signal);
  });

  it("maps a catalog entry to pi's provider model shape", async () => {
    mockFetch({ data: [qgModel()] });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.cost.cacheWrite).toBe(model.cost.input);
    expect(model).toEqual({
      id: "qg-model-1",
      name: "QG Model 1",
      reasoning: true,
      input: ["text"],
      contextWindow: 128000,
      maxTokens: 8192,
      cost: { input: 0.32, output: 0.97, cacheRead: 0.033, cacheWrite: 0.32 },
      compat: expect.objectContaining({
        supportsStore: false,
        supportsDeveloperRole: false,
        maxTokensField: "max_tokens",
        supportsLongCacheRetention: false,
      }),
      thinkingLevelMap: {
        minimal: null,
        low: "low",
        medium: null,
        high: "high",
        xhigh: null,
        max: null,
      },
    });
  });

  it("builds the default effort map when the API publishes none", async () => {
    mockFetch({ data: [qgModel({ reasoning_efforts: undefined })] });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.thinkingLevelMap).toEqual({
      minimal: "minimal",
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    });
  });

  it("accepts supported_reasoning_levels as effort metadata", async () => {
    mockFetch({
      data: [
        qgModel({
          reasoning_efforts: undefined,
          supported_reasoning_levels: [{ effort: "medium" }],
        }),
      ],
    });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.thinkingLevelMap).toEqual({
      minimal: null,
      low: null,
      medium: "medium",
      high: null,
      xhigh: null,
      max: null,
    });
  });

  it("omits thinkingLevelMap for non-reasoning models", async () => {
    mockFetch({
      data: [qgModel({ capabilities: { tools: true, vision: false, reasoning: false } })],
    });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.reasoning).toBe(false);
    expect(model).not.toHaveProperty("thinkingLevelMap");
  });

  it("marks vision models as accepting images", async () => {
    mockFetch({
      data: [qgModel({ capabilities: { tools: true, vision: true, reasoning: false } })],
    });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.input).toEqual(["text", "image"]);
  });

  it("skips non-chat catalog entries", async () => {
    mockFetch({
      data: [
        qgModel({ id: "img", type: "image" }),
        qgModel({ id: "vid", type: "video" }),
        qgModel({ id: "dec", type: "decision" }),
        qgModel({ id: "ok" }),
      ],
    });
    const { provider } = register();
    const models = await provider.refreshModels(refreshContext() as never);
    expect(models.map((model: any) => model.id)).toEqual(["ok"]);
  });

  it("skips entries without a usable context window", async () => {
    mockFetch({
      data: [
        qgModel({ id: "null-ctx", context_length: null }),
        qgModel({ id: "no-ctx", context_length: undefined }),
        qgModel({ id: "zero-ctx", context_length: 0 }),
        qgModel({ id: "ok" }),
      ],
    });
    const { provider } = register();
    const models = await provider.refreshModels(refreshContext() as never);
    expect(models.map((model: any) => model.id)).toEqual(["ok"]);
  });

  it("falls back to the context window when max_output_tokens is missing", async () => {
    mockFetch({ data: [qgModel({ max_output_tokens: null })] });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.maxTokens).toBe(128000);
  });

  it("falls back to the id when display_name is missing", async () => {
    mockFetch({ data: [qgModel({ display_name: null })] });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.name).toBe("qg-model-1");
  });

  it("flags absent pricing as unknown instead of a silent $0", async () => {
    mockFetch({ data: [qgModel({ pricing: null })] });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(model.label).toBe("price: unknown");
  });

  it("flags partial pricing while keeping the rates it does publish", async () => {
    mockFetch({ data: [qgModel({ pricing: { input: "0.32" } })] });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.cost).toEqual({ input: 0.32, output: 0, cacheRead: 0, cacheWrite: 0.32 });
    expect(model.label).toBe("price: unknown");
  });

  it("never reads BRL pricing as USD", async () => {
    mockFetch({
      data: [
        qgModel({
          pricing: { currency: "BRL", input: "1.73", output: "5.28", cached_input: "0.18" },
        }),
      ],
    });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    expect(model.label).toBe("price: unknown");
  });

  it("leaves complete USD pricing unlabeled", async () => {
    mockFetch({ data: [qgModel()] });
    const { provider } = register();
    const [model] = await provider.refreshModels(refreshContext() as never);
    expect(model.cost).toEqual({ input: 0.32, output: 0.97, cacheRead: 0.033, cacheWrite: 0.32 });
    expect(model.label).toBeUndefined();
  });

  it("persists the mapped catalog for the offline restore pass", async () => {
    mockFetch({ data: [qgModel()] });
    const { provider } = register();
    const context = refreshContext();
    const models = await provider.refreshModels(context as never);
    expect(context.publish).toHaveBeenCalledTimes(1);
    expect(context.publish).toHaveBeenCalledWith({
      persist: { models, checkedAt: expect.any(Number) },
    });
  });

  it("returns the stored catalog without fetching when the network is off", async () => {
    const fetchMock = mockFetch({ data: [] });
    const { provider } = register();
    const context = refreshContext({ allowNetwork: false, stored: storedEntry() });
    const models = await provider.refreshModels(context as never);
    expect(models).toEqual(storedEntry().models);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(context.publish).not.toHaveBeenCalled();
  });

  it("returns an empty catalog when offline with nothing stored", async () => {
    const fetchMock = mockFetch({ data: [] });
    const { provider } = register();
    const models = await provider.refreshModels(refreshContext({ allowNetwork: false }) as never);
    expect(models).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the stored catalog when no credential was resolved", async () => {
    const fetchMock = mockFetch({ data: [] });
    const { provider } = register();
    const context = refreshContext({ credential: undefined, stored: storedEntry() });
    const models = await provider.refreshModels(context as never);
    expect(models).toEqual(storedEntry().models);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(context.publish).not.toHaveBeenCalled();
  });

  it("keeps the stored catalog for non-api-key credentials", async () => {
    const fetchMock = mockFetch({ data: [] });
    const { provider } = register();
    const context = refreshContext({
      credential: { type: "oauth", token: "tok" },
      stored: storedEntry(),
    });
    const models = await provider.refreshModels(context as never);
    expect(models).toEqual(storedEntry().models);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws on a failed fetch", async () => {
    mockFetch(new Response("boom", { status: 500, statusText: "Internal Server Error" }));
    const { provider } = register();
    await expect(provider.refreshModels(refreshContext() as never)).rejects.toThrow(
      /Failed to fetch Quebra-Galho models: 500/,
    );
  });

  it("throws on an unexpected payload shape", async () => {
    mockFetch({ models: [] });
    const { provider } = register();
    await expect(provider.refreshModels(refreshContext() as never)).rejects.toThrow(
      /Invalid response format/,
    );
  });
});
