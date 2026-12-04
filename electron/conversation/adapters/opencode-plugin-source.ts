/**
 * OpenCode plugin installed at ~/.config/opencode/plugins/agentvault-capture.js.
 * It uses only the documented OpenCode plugin/event APIs and writes a local
 * JSONL spool under ~/.agentvault/capture. It never transmits data and never
 * records tool inputs/outputs or reasoning text.
 */
export const OPENCODE_PLUGIN_MARKER = 'agentvault-capture v1';
export const OPENCODE_PLUGIN_FILE_NAME = 'agentvault-capture.js';

export const OPENCODE_PLUGIN_SOURCE = `// agentvault-capture v1: managed by AgentVault. Local-only JSONL spool.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Plugin } from "@opencode/plugin"

const SPOOL_DIR = path.join(os.homedir(), ".agentvault", "capture")
const SPOOL_FILE = path.join(SPOOL_DIR, "opencode-events.jsonl")
const MAX_BYTES = 5 * 1024 * 1024
const TYPES = [
  "session.created",
  "session.deleted",
  "session.inbox.enqueued",
  "session.inbox.delivered",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.idle",
  "session.text.ended",
  "session.tool.input.started",
  "session.tool.success",
  "session.tool.failed",
]

function normalize(event) {
  try {
    const data = event && event.data ? event.data : {}
    const sessionID = typeof data.sessionID === "string" ? data.sessionID : null
    if (!sessionID) return null
    const created = typeof event.created === "number" ? event.created : Date.now()
    const location = event.location || data.location || null
    const workingDirectory =
      location && typeof location.directory === "string" ? location.directory : null
    const base = {
      v: 1,
      timestamp: new Date(created).toISOString(),
      receivedAt: new Date().toISOString(),
      sessionID,
      workingDirectory,
    }
    switch (event.type) {
      case "session.created":
        return {
          ...base,
          kind: "session_started",
          title: typeof data.title === "string" ? data.title : null,
        }
      case "session.deleted":
        return { ...base, kind: "session_ended" }
      case "session.inbox.enqueued": {
        const item = data.item || {}
        if (item.type !== "user" || !item.payload) return null
        const text = typeof item.payload.text === "string" ? item.payload.text : ""
        if (text.trim().length === 0) return null
        return { ...base, kind: "prompt", promptId: data.inboxID, text }
      }
      case "session.inbox.delivered":
        return { ...base, kind: "prompt_delivered", promptId: data.inboxID }
      case "session.text.ended": {
        const text = typeof data.text === "string" ? data.text : ""
        if (text.trim().length === 0) return null
        return {
          ...base,
          kind: "response",
          assistantMessageId: data.assistantMessageID,
          text,
        }
      }
      case "session.tool.input.started":
        return {
          ...base,
          kind: "tool_started",
          toolId: data.id,
          toolName: data.name,
        }
      case "session.tool.success":
        return { ...base, kind: "tool_completed", toolId: data.id, status: "success" }
      case "session.tool.failed":
        return { ...base, kind: "tool_completed", toolId: data.id, status: "failed" }
      case "session.execution.succeeded":
      case "session.execution.failed":
      case "session.execution.interrupted":
      case "session.idle":
        return { ...base, kind: "turn_completed", reason: event.type }
      default:
        return null
    }
  } catch {
    return null
  }
}

function append(record) {
  try {
    fs.mkdirSync(SPOOL_DIR, { recursive: true })
    try {
      if (fs.statSync(SPOOL_FILE).size > MAX_BYTES) {
        const rotated = path.join(SPOOL_DIR, "opencode-events." + Date.now() + ".jsonl")
        fs.renameSync(SPOOL_FILE, rotated)
      }
    } catch {
      // active spool does not exist yet
    }
    fs.appendFileSync(SPOOL_FILE, JSON.stringify(record) + "\\n", "utf8")
  } catch {
    // capture failures must never interrupt OpenCode
  }
}

export default Plugin.define({
  id: "agentvault-capture",
  async setup(ctx) {
    const controller = new AbortController()
    const consume = async () => {
      for await (const event of ctx.event.subscribe({ types: TYPES, signal: controller.signal })) {
        const record = normalize(event)
        if (record) append(record)
      }
    }
    void consume().catch(() => {})
    return () => controller.abort()
  },
})
`;
