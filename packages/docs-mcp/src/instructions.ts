/**
 * The Docs prompt block. MCP clients get it as the server instructions, the Pi bridge appends it to the system
 * prompt, and agent-config copies it from `cli.ts instructions`. It says when to use the Docs tools and which tool
 * to call first. The rules live in docs_guidance topics. At most 12 lines and 800 bytes (mcp.test.ts).
 * Pi loads this file under Node, so it imports nothing.
 */
export const INSTRUCTIONS = [
  "Use Docs tools for Docs System pages. Never edit doc.json or sidecars directly.",
  "Call docs_capabilities first for project IDs. Call docs_begin to edit. It returns task_id and the XML authoring guide.",
  "Answer the reader’s main question first. State prerequisites before action. Keep checks and recovery with each step.",
  "Keep the decision, useful visuals and any risk together. Link to child pages when supporting data obscures the answer.",
  "Choose a typed block from docs_begin. Draw routes with canvas and exchanges with sequence. Get cards via docs_guidance with task_id and component.",
  "Use typed tools with task_id and the docs_read hash. Fix issues when ok is false.",
  "Run docs_check with task_id on each changed page before reporting.",
  "After compaction, call docs_begin again to refresh the guide.",
].join("\n");
