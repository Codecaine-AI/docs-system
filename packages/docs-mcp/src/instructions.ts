/**
 * The Docs prompt block. MCP clients get it as the server instructions, the Pi bridge appends it to the system
 * prompt, and agent-config copies it from `cli.ts instructions`. It says when to use the Docs tools and which tool
 * to call first. The rules live in docs_guidance topics. At most 12 lines and 800 bytes (mcp.test.ts).
 * Pi loads this file under Node, so it imports nothing.
 */
export const INSTRUCTIONS = [
  "Use the Docs tools to read and edit a Docs System corpus. Never write doc.json or sidecars directly.",
  "Call docs_capabilities first for project ids. Call docs_begin to start editing; it returns task_id and your compact XML authoring guide.",
  "Answer the reader’s main question first. Draw branches and boundaries with canvas, exchanges with sequence. Pair the visual with one short takeaway. Keep exceptions beside it.",
  "Choose a typed block from docs_begin. Read docs_guidance before batch edits. Single inserts can return a component card.",
  "Edit through typed tools with task_id and the docs_read hash. Fix issues when ok is false.",
  "Run docs_check with task_id on each changed page before you report.",
  "After context compaction, call docs_begin again to refresh the authoring guide.",
].join("\n");
