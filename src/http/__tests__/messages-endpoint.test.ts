import { describe, it, expect } from "vitest";
import { createApp } from "../server.js";
import { ClassifiedError } from "../../providers/base.js";
import type { Provider, AnthropicSSEEvent } from "../../providers/base.js";

const ORIGIN = "http://localhost:3000";

/** Provider whose stream yields the given events, or throws `throwErr`. */
function streamingProvider(
  name: string,
  events: AnthropicSSEEvent[],
  throwErr?: unknown,
): Provider {
  return {
    name,
    detect: async () => ({ installed: true, binary: `/bin/${name}`, version: "1" }),
    async *stream() {
      for (const e of events) yield e;
      if (throwErr) throw throwErr;
    },
  };
}

function appWith(claude: Provider, codex?: Provider) {
  return createApp({
    token: "tok",
    providers: { claude, codex: codex ?? streamingProvider("codex", []) },
  });
}

function post(app: ReturnType<typeof createApp>, body: unknown, headers: Record<string, string> = {}) {
  return app.request("/v1/messages", {
    method: "POST",
    headers: {
      Authorization: "Bearer tok",
      "Content-Type": "application/json",
      Origin: ORIGIN,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const OK_BODY = {
  model: "claude-sonnet-4",
  max_tokens: 100,
  messages: [{ role: "user", content: "hello" }],
  stream: true,
};

describe("/v1/messages", () => {
  it("requires Bearer auth", async () => {
    const res = await appWith(streamingProvider("claude", [])).request("/v1/messages", {
      method: "POST",
      body: JSON.stringify(OK_BODY),
    });
    expect(res.status).toBe(401);
  });

  it("rejects a non-JSON body with 400 invalid_request", async () => {
    const res = await post(appWith(streamingProvider("claude", [])), "not json{");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { type: string } };
    expect(body.error.type).toBe("invalid_request");
  });

  it("rejects a schema-invalid body with 400 and field detail", async () => {
    const app = appWith(streamingProvider("claude", []));
    // missing model + empty messages
    const res = await post(app, { messages: [] });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { type: string; message: string } };
    expect(body.error.type).toBe("invalid_request");
    expect(body.error.message).toMatch(/model|messages/);
  });

  it("streams provider events as Anthropic SSE on a 200 text/event-stream", async () => {
    const events: AnthropicSSEEvent[] = [
      { type: "message_start", message: { id: "m1", model: "claude" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hello" } },
      { type: "message_stop" },
    ];
    const res = await post(appWith(streamingProvider("claude", events)), OK_BODY);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const text = await res.text();
    expect(text).toContain("event: message_start");
    expect(text).toContain('"text":"Hello"');
    expect(text).toContain("event: message_stop");
  });

  it("REGRESSION: the streaming response carries the CORS header for an allowed origin", async () => {
    // beta.4 bug: the raw new Response() bypassed Hono middleware, so the
    // browser blocked the stream with "No Access-Control-Allow-Origin header".
    const res = await post(appWith(streamingProvider("claude", [{ type: "message_stop" }])), OK_BODY);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });

  it("surfaces a ClassifiedError(subscription_limit) as a rate_limit_exceeded error event", async () => {
    const err = new ClassifiedError("Pro cap reached", {
      category: "subscription_limit",
      retryAfterSeconds: 42,
    });
    const res = await post(
      appWith(streamingProvider("claude", [{ type: "message_start", message: { id: "m", model: "c" } }], err)),
      OK_BODY,
    );
    const text = await res.text();
    expect(text).toContain("event: error");
    expect(text).toContain("rate_limit_exceeded");
    expect(text).toContain('"retry_after_seconds":42');
  });

  it("sends the reset time of a spent window, and exactly one terminal event", async () => {
    const err = new ClassifiedError("Claude subscription limit reached (exit 1): You've hit your session limit · resets 10:10pm (Europe/London)", {
      category: "subscription_limit",
      resetsAt: "10:10pm (Europe/London)",
    });
    const res = await post(
      appWith(streamingProvider("claude", [{ type: "message_start", message: { id: "m", model: "c" } }], err)),
      OK_BODY,
    );
    const text = await res.text();
    expect(text).toContain('"category":"subscription_limit"');
    expect(text).toContain('"resets_at":"10:10pm (Europe/London)"');
    expect(text.match(/^event: error$/gm)).toHaveLength(1);
    expect(text).not.toContain("event: message_stop");
    expect(text).not.toContain("content_block_delta");
  });

  it("omits resets_at when the CLI named no reset", async () => {
    const err = new ClassifiedError("boom", { category: "rate_limited", retryAfterSeconds: 7 });
    const res = await post(
      appWith(streamingProvider("claude", [{ type: "message_start", message: { id: "m", model: "c" } }], err)),
      OK_BODY,
    );
    expect(await res.text()).not.toContain("resets_at");
  });

  // CLI #27 wire contract. The app needs to tell "your allowance is spent" from
  // "the provider is throttling or overloaded" to offer the right recovery, and
  // the legacy `type` field cannot express that: both throttling kinds map to
  // rate_limit_exceeded there. So the precise category rides alongside it.
  //
  // ADDITIVE on purpose: `type` keeps its old values so an older paired bridge or
  // client is unaffected mid-upgrade. proposition-app#651 consumes `category`.
  it.each([
    { category: "subscription_limit" as const, legacyType: "rate_limit_exceeded" },
    { category: "rate_limited" as const, legacyType: "rate_limit_exceeded" },
    { category: "overloaded" as const, legacyType: "overloaded" },
  ])("carries the precise category $category alongside legacy type $legacyType", async ({ category, legacyType }) => {
    const err = new ClassifiedError("boom", { category, retryAfterSeconds: 7 });
    const res = await post(
      appWith(streamingProvider("claude", [{ type: "message_start", message: { id: "m", model: "c" } }], err)),
      OK_BODY,
    );
    const text = await res.text();
    expect(text).toContain(`"category":"${category}"`);
    expect(text).toContain(`"type":"${legacyType}"`);
    expect(text).toContain('"retry_after_seconds":7');
  });

  it("surfaces a generic provider error as an internal_error event (never hangs)", async () => {
    const res = await post(
      appWith(streamingProvider("claude", [], new Error("boom"))),
      OK_BODY,
    );
    const text = await res.text();
    expect(text).toContain("event: error");
    expect(text).toContain("internal_error");
    expect(text).toContain("boom");
  });

  // #14: the SeanPropApp bridge always sends the generic pseudo-model
  // "subscription". It must route by what is INSTALLED, never blind-default to
  // Claude — a Codex/ChatGPT user with no Claude CLI used to get
  // "Claude CLI exited with code 1".
  function detectableProvider(
    name: string,
    installed: boolean,
    events: AnthropicSSEEvent[],
  ): Provider {
    return {
      name,
      detect: async () => ({
        installed,
        ...(installed ? { binary: `/bin/${name}`, version: "1" } : { reason: "not found" }),
      }),
      async *stream() {
        for (const e of events) yield e;
      },
    };
  }
  const sub = (model = "subscription") => ({ ...OK_BODY, model });

  it("REGRESSION (#14): generic 'subscription' routes to Codex when only Codex is installed", async () => {
    const claude = detectableProvider("claude", false, [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "FROM_CLAUDE" } },
      { type: "message_stop" },
    ]);
    const codex = detectableProvider("codex", true, [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "FROM_CODEX" } },
      { type: "message_stop" },
    ]);
    const text = await (await post(appWith(claude, codex), sub())).text();
    expect(text).toContain("FROM_CODEX");
    expect(text).not.toContain("FROM_CLAUDE");
  });

  it("generic 'subscription' prefers Claude when both are installed (no regression)", async () => {
    const claude = detectableProvider("claude", true, [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "FROM_CLAUDE" } },
      { type: "message_stop" },
    ]);
    const codex = detectableProvider("codex", true, [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "FROM_CODEX" } },
      { type: "message_stop" },
    ]);
    const text = await (await post(appWith(claude, codex), sub())).text();
    expect(text).toContain("FROM_CLAUDE");
    expect(text).not.toContain("FROM_CODEX");
  });

  it("runs on the CLI the user chose when both are installed, and rejects an unknown one (#16)", async () => {
    const say = (t: string): AnthropicSSEEvent[] => [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } },
      { type: "message_stop" },
    ];
    const app = appWith(detectableProvider("claude", true, say("FROM_CLAUDE")), detectableProvider("codex", true, say("FROM_CODEX")));
    expect(await (await post(app, { ...sub(), provider: "codex" })).text()).toContain("FROM_CODEX");
    expect((await post(app, { ...sub(), provider: "bash" })).status).toBe(400);
  });

  it("REGRESSION (#14): generic 'subscription' with NO CLI installed emits a vendor-neutral error, not a Claude crash", async () => {
    const claude = detectableProvider("claude", false, []);
    const codex = detectableProvider("codex", false, []);
    const text = await (await post(appWith(claude, codex), sub())).text();
    expect(text).toContain("event: error");
    expect(text).toContain("No supported CLI detected");
    expect(text).not.toMatch(/Claude CLI exited/);
  });

  it("routes by model: gpt-* goes to codex, claude-* to claude", async () => {
    const claude = streamingProvider("claude", [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "FROM_CLAUDE" } },
      { type: "message_stop" },
    ]);
    const codex = streamingProvider("codex", [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "FROM_CODEX" } },
      { type: "message_stop" },
    ]);
    const app = appWith(claude, codex);
    const claudeText = await (await post(app, { ...OK_BODY, model: "claude-sonnet-4" })).text();
    expect(claudeText).toContain("FROM_CLAUDE");
    const gptText = await (await post(app, { ...OK_BODY, model: "gpt-4o" })).text();
    expect(gptText).toContain("FROM_CODEX");
  });
});
