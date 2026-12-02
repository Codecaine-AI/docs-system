import { Data, Effect } from "effect";
import { INSTRUCTIONS } from "./instructions";

/** pi has no built-in MCP client. This extension exposes the server's real schemas and appends the Docs prompt block. */
export interface PiLaunchConfig { command: string; args: string[] }
interface ToolSchema { name: string; description?: string | undefined; inputSchema: Record<string, unknown> }
interface ToolResult { content: Array<Record<string, unknown>>; isError?: boolean; structuredContent?: unknown }
export interface BridgeConnection {
  listTools(params?: { cursor?: string }): Promise<{ tools: ToolSchema[]; nextCursor?: string | undefined }>;
  callTool(params: { name: string; arguments: Record<string, unknown> }, options?: { signal?: AbortSignal }): Promise<ToolResult>;
  close(): Promise<void>;
}
export interface PiContext { cwd: string; ui?: { notify(message: string, level?: "info" | "warning" | "error"): void } }
interface PiTool {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(id: string, params: Record<string, unknown>, signal?: AbortSignal, onUpdate?: unknown, ctx?: PiContext): Promise<{ content: Array<Record<string, unknown>>; details: unknown }>;
}
/** Structural types keep the bridge independent of pi's package rename/version. */
export interface PiExtensionAPI {
  on(event: "session_start" | "session_shutdown" | "before_agent_start", callback: (event: Record<string, unknown>, ctx: PiContext) => Promise<unknown>): void;
  registerTool(tool: PiTool): void;
}

/** The bridge failed: it did not connect, a tools page repeated its cursor, the server is gone, or a call failed. */
export class PiBridgeError extends Data.TaggedError("PiBridgeError")<{ readonly message: string }> {}
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new PiBridgeError({ message: messageOf(cause) }) });

/** Start `codecaine-docs mcp` for the session's folder and connect an MCP client to it. A failed connect closes the transport. */
const connectEffect = Effect.fn("pi.connect")(function* (config: PiLaunchConfig, cwd: string) {
  const [{ Client }, { StdioClientTransport }] = yield* attempt(() => Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"),
    import("@modelcontextprotocol/sdk/client/stdio.js"),
  ]));
  const transport = new StdioClientTransport({ command: config.command, args: [...config.args, "--workspace", cwd], cwd, stderr: "inherit" });
  const client = new Client({ name: "codecaine-pi", version: "0.1.0" });
  yield* attempt(() => client.connect(transport, { timeout: 30_000 })).pipe(
    Effect.tapError(() => attempt(() => transport.close()).pipe(Effect.ignore)),
  );
  const connection: BridgeConnection = {
    listTools: (params) => client.listTools(params),
    callTool: (params, options) => client.callTool(params, undefined, { ...(options?.signal ? { signal: options.signal } : {}), timeout: 120_000 }) as Promise<ToolResult>,
    close: () => client.close(),
  };
  return connection;
});
/** Promise facade of the default connect. It rejects with PiBridgeError. */
const connect = (config: PiLaunchConfig, cwd: string): Promise<BridgeConnection> => Effect.runPromise(connectEffect(config, cwd));

export function createPiExtension(config: PiLaunchConfig, connectClient = connect) {
  return (pi: PiExtensionAPI) => {
    let connection: BridgeConnection | undefined;
    const close = Effect.suspend(() => {
      const previous = connection;
      connection = undefined;
      return previous ? attempt(() => previous.close()) : Effect.void;
    });
    /** One tool call through the bridge. A refusal from the server fails with its text. */
    const call = (name: string, params: Record<string, unknown>, signal: AbortSignal | undefined) => Effect.gen(function* () {
      const open = connection;
      if (!open) return yield* new PiBridgeError({ message: "Docs System is disconnected. Run /reload to reconnect." });
      const result = yield* attempt(() => open.callTool({ name, arguments: params }, signal ? { signal } : {}));
      const content = result.content.map((item) => item.type === "text" || item.type === "image" ? item : { type: "text", text: JSON.stringify(item) });
      if (result.isError) return yield* new PiBridgeError({ message: content.map((item) => item.text ?? JSON.stringify(item)).join("\n") });
      return { content, details: result.structuredContent ?? {} };
    });
    /** Connect for the session's folder and register every tool the server lists, page by page. */
    const start = (ctx: PiContext) => Effect.gen(function* () {
      yield* close;
      // The one runner of each registered tool's calls: the services this session started with.
      const run = Effect.runPromiseWith(yield* Effect.context<never>());
      const opened = yield* attempt(() => connectClient(config, ctx.cwd));
      connection = opened;
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        const page = yield* attempt(() => opened.listTools(cursor ? { cursor } : undefined));
        for (const tool of page.tools) {
          pi.registerTool({
            name: tool.name,
            label: `Docs System ${tool.name}`,
            description: tool.description ?? tool.name,
            parameters: tool.inputSchema,
            execute: (_id, params, signal) => run(call(tool.name, params, signal)),
          });
        }
        cursor = page.nextCursor;
        if (cursor && seenCursors.has(cursor)) return yield* new PiBridgeError({ message: "Docs System returned a repeated tools cursor" });
        if (cursor) seenCursors.add(cursor);
      } while (cursor);
    }).pipe(Effect.tapError((error) => close.pipe(
      Effect.ignore,
      Effect.andThen(Effect.sync(() => ctx.ui?.notify(`Docs System connection failed: ${error.message}`, "error"))),
    )));
    // Factories also run without a session. Start processes only after session_start.
    // Each pi event handler is a runner: pi awaits the Promise it returns.
    pi.on("session_start", (_event, ctx) => Effect.runPromise(start(ctx)));
    pi.on("before_agent_start", (event) => Promise.resolve(connection ? { systemPrompt: `${event.systemPrompt ?? ""}\n\n${INSTRUCTIONS}` } : undefined));
    pi.on("session_shutdown", () => Effect.runPromise(close));
  };
}
