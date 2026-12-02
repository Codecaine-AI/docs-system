// docs_asset_upload with file_path: the client (the MCP bridge or the docs CLI) reads a file on its own machine and
// streams it to the project asset route of its docs server, local or remote. The server never reads a client path.
import { stat } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { MAX_ASSET_BYTES, MAX_VIDEO_ASSET_BYTES, inferAssetContentType } from '@codecaine-ai/docs-server/confine';
import { Effect } from 'effect';
import { DaemonUnavailable, daemonRequest, type DaemonState } from './lifecycle';
import type { DocsToolResult } from './tools';

/** The header of an agent upload that names its task. Its presence marks the upload as an agent's. */
export const TASK_ID_HEADER = 'x-docs-task-id';

/** True for a docs_asset_upload call that the client must answer by reading a local file. */
export const isFileUpload = (name: string, args: Record<string, unknown>) => name === 'docs_asset_upload' && args.file_path != null;

/** The asset route of a request: 'asset' for POST /api/assets, 'video' for POST /api/assets/video, else null. */
export function assetUploadKind(request: Request): 'asset' | 'video' | null {
 if (request.method !== 'POST') return null;
 const match = new URL(request.url).pathname.match(/\/api\/assets(\/video)?\/?$/);
 return match ? (match[1] ? 'video' : 'asset') : null;
}

/** The store input of a raw-body agent upload: bundlePath and filename in the query, the type in Content-Type. */
export function assetUploadRequest(request: Request) {
 const query = new URL(request.url).searchParams;
 const bundlePath = query.get('bundlePath'), filename = query.get('filename');
 if (!bundlePath) return { ok: false as const, detail: 'An agent upload needs the bundlePath query parameter.' };
 if (!filename) return { ok: false as const, detail: 'An agent upload needs the filename query parameter.' };
 const type = request.headers.get('content-type') ?? '';
 const size = Number(request.headers.get('content-length') ?? 0) || 0;
 const empty = () => new ReadableStream<Uint8Array>({ start: controller => controller.close() });
 const file = { name: filename, type, size, arrayBuffer: () => request.arrayBuffer(), stream: () => request.body ?? empty() };
 return { ok: true as const, value: { file, bundlePath, ...(type ? { kind: type } : {}) } };
}

const reply = (data: Record<string, unknown>): DocsToolResult =>
 ({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, ...(data.ok === false ? { isError: true } : {}) });
const invalid = (path: string, message: string) => reply({ ok: false, status: 400, detail: 'Tool arguments failed validation.', issues: [{ path, message }] });
const text = (value: unknown) => typeof value === 'string' && value.length > 0;

/**
 * Answers a docs_asset_upload call that sends file_path. It reads the file at file_path (relative paths resolve
 * against `cwd`) and streams it, never as base64, to POST /projects/<project>/api/assets, or /api/assets/video for a
 * video/* type, on the server of `state`, with the task_id header. filename defaults to the file's name and
 * content_type to the type of its extension. The reply has the shape of a base64 upload's reply.
 * It fails only with DaemonUnavailable, when the server does not answer.
 */
export const uploadAssetFile = Effect.fn('assets.uploadFile')(function* (state: DaemonState, args: Record<string, unknown>, cwd: string) {
 if (args.base64 != null) return invalid('', 'Send exactly one of base64 or file_path, not base64 and file_path.');
 for (const field of ['project', 'file_path'] as const) if (!text(args[field])) return invalid(`/${field}`, `${field} must be a non-empty string.`);
 if (typeof args.path !== 'string') return invalid('/path', 'path must be a string.');
 for (const field of ['filename', 'content_type', 'task_id'] as const) if (args[field] != null && !text(args[field])) return invalid(`/${field}`, `${field} must be a non-empty string.`);
 const file = resolve(cwd, args.file_path as string);
 const info = yield* Effect.tryPromise(() => stat(file)).pipe(Effect.orElseSucceed(() => undefined));
 if (!info) return reply({ ok: false, status: 400, detail: `Cannot read file_path: ${file}` });
 if (!info.isFile()) return reply({ ok: false, status: 400, detail: `file_path is not a file: ${file}` });
 const size = info.size;
 const filename = (args.filename as string | undefined) ?? basename(file);
 const contentType = (args.content_type as string | undefined) ?? inferAssetContentType(filename);
 const video = contentType.startsWith('video/');
 const cap = video ? MAX_VIDEO_ASSET_BYTES : MAX_ASSET_BYTES;
 // The server enforces the cap on the bytes it writes. This check only saves sending a file it would refuse.
 if (size > cap) return reply({ ok: false, status: 413, detail: `${video ? 'Video' : 'Asset'} exceeds size cap of ${cap} bytes: ${filename}` });
 const query = new URLSearchParams({ bundlePath: args.path, filename });
 const pathname = `/projects/${encodeURIComponent(args.project as string)}/api/assets${video ? '/video' : ''}?${query}`;
 const response = yield* daemonRequest(state, pathname, {
  method: 'POST',
  headers: { 'Content-Type': contentType, [TASK_ID_HEADER]: (args.task_id as string | undefined) ?? '' },
  body: Bun.file(file),
 });
 const body = yield* Effect.tryPromise({ try: () => response.text(), catch: (cause) => new DaemonUnavailable({ message: cause instanceof Error ? cause.message : String(cause) }) });
 // A proxy or auth refusal answers plain text.
 const data: Record<string, unknown> = yield* Effect.try(() => JSON.parse(body) as Record<string, unknown>).pipe(Effect.orElseSucceed(() => ({})));
 if (response.ok) return reply({ ok: true, response: data });
 return reply({ ok: false, status: response.status, detail: typeof data.detail === 'string' ? data.detail : body || `Docs service error: ${response.status}` });
});
