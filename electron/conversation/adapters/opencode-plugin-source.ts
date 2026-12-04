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

const SPOOL_DIR = path.join(os.homedir(), ".agentvault", "capture")
const SPOOL_FILE = path.join(SPOOL_DIR, "opencode-events.jsonl")
const MAX_BYTES = 5 * 1024 * 1024
const FILE_INPUT_KEYS = ["filePath", "file_path", "path", "notebook_path"]

function append(record) {
  try {
    fs.mkdirSync(SPOOL_DIR, { recursive: true })
    try {
      if (fs.statSync(SPOOL_FILE).size > MAX_BYTES) {
        fs.renameSync(SPOOL_FILE, path.join(SPOOL_DIR, "opencode-events." + Date.now() + ".jsonl"))
      }
    } catch {
      // active spool does not exist yet
    }
    fs.appendFileSync(SPOOL_FILE, JSON.stringify(record) + "\\n", "utf8")
  } catch {
    // capture failures must never interrupt OpenCode
  }
}

function toolFilePath(input) {
  if (!input || typeof input !== "object") return null
  for (const key of FILE_INPUT_KEYS) {
    const value = input[key]
    if (typeof value === "string" && value.trim().length > 0) return value
  }
  return null
}

function iso(value) {
  return new Date(typeof value === "number" ? value : Date.now()).toISOString()
}

const plugin = async ({ directory }) => {
  const sessions = new Map()
  const textParts = new Map()
  const emittedPrompts = new Set()
  const emittedResponses = new Set()
  const toolStates = new Map()

  const sessionMeta = (sessionID) =>
    sessions.get(sessionID) || { directory: directory || null, title: null }

  const record = (sessionID, kind, extra, timestamp) => {
    const meta = sessionMeta(sessionID)
    append(
      Object.assign(
        {
          v: 1,
          timestamp: iso(timestamp),
          receivedAt: new Date().toISOString(),
          sessionID,
          workingDirectory: meta.directory,
          kind,
        },
        extra,
      ),
    )
  }

  const rememberSession = (info) => {
    if (!info || typeof info.id !== "string") return null
    const meta = {
      directory:
        typeof info.directory === "string" ? info.directory : directory || null,
      title: typeof info.title === "string" ? info.title : null,
      created:
        info.time && typeof info.time.created === "number" ? info.time.created : null,
    }
    sessions.set(info.id, meta)
    return meta
  }

  const flushResponse = (messageID, sessionID, parentID, timestamp) => {
    if (emittedResponses.has(messageID)) return
    const parts = textParts.get(messageID)
    if (!parts || parts.size === 0) return
    const text = Array.from(parts.values()).join("").trim()
    if (text.length === 0) return
    emittedResponses.add(messageID)
    textParts.delete(messageID)
    if (parentID) record(sessionID, "prompt_delivered", { promptId: parentID }, timestamp)
    record(
      sessionID,
      "response",
      { assistantMessageId: messageID, promptId: parentID, text },
      timestamp,
    )
  }

  const handleTool = (part) => {
    if (typeof part.sessionID !== "string") return
    const toolId =
      typeof part.callID === "string"
        ? part.callID
        : typeof part.id === "string"
          ? part.id
          : null
    if (!toolId) return
    const state = part.state || {}
    const status = typeof state.status === "string" ? state.status : null
    if (!status) return
    const key = part.sessionID + "|" + toolId
    const previous = toolStates.get(key)
    const toolName = typeof part.tool === "string" ? part.tool : "tool"
    const filePath = toolFilePath(state.input)
    const startedAt =
      state.time && typeof state.time.start === "number" ? state.time.start : null
    const endedAt = state.time && typeof state.time.end === "number" ? state.time.end : null

    if ((status === "pending" || status === "running") && previous !== "started") {
      toolStates.set(key, "started")
      record(part.sessionID, "tool_started", { toolId, toolName, filePath }, startedAt)
    }
    if (status === "completed" || status === "error") {
      if (previous !== "started") {
        toolStates.set(key, "started")
        record(part.sessionID, "tool_started", { toolId, toolName, filePath }, startedAt)
      }
      toolStates.set(key, "finished")
      record(
        part.sessionID,
        "tool_completed",
        {
          toolId,
          toolName,
          filePath,
          status: status === "completed" ? "success" : "failed",
        },
        endedAt,
      )
    }
  }

  return {
    "chat.message": async (input, output) => {
      const message = output && output.message ? output.message : null
      const sessionID =
        typeof input.sessionID === "string"
          ? input.sessionID
          : message
            ? message.sessionID
            : null
      const messageID = message && typeof message.id === "string" ? message.id : null
      if (!sessionID || !messageID || emittedPrompts.has(messageID)) return
      const text = (output.parts || [])
        .filter((part) => part && part.type === "text" && typeof part.text === "string")
        .map((part) => part.text)
        .join("\\n")
        .trim()
      if (text.length === 0) return
      emittedPrompts.add(messageID)
      const created =
        message.time && typeof message.time.created === "number" ? message.time.created : null
      record(sessionID, "prompt", { promptId: messageID, text }, created)
      record(sessionID, "prompt_delivered", { promptId: messageID }, created)
    },
    event: async ({ event }) => {
      if (!event || typeof event.type !== "string") return
      const properties = event.properties || {}
      switch (event.type) {
        case "session.created": {
          const info = properties.info
          const meta = rememberSession(info)
          if (meta) record(info.id, "session_started", { title: meta.title }, meta.created)
          break
        }
        case "session.deleted": {
          const info = properties.info
          if (info && typeof info.id === "string") {
            record(info.id, "session_ended", {}, null)
            sessions.delete(info.id)
          }
          break
        }
        case "message.updated": {
          const info = properties.info
          if (!info || typeof info.id !== "string" || typeof info.sessionID !== "string") {
            break
          }
          if (info.role === "assistant" && info.time && typeof info.time.completed === "number") {
            flushResponse(
              info.id,
              info.sessionID,
              typeof info.parentID === "string" ? info.parentID : null,
              info.time.completed,
            )
          }
          break
        }
        case "message.part.updated": {
          const part = properties.part
          if (!part || typeof part.sessionID !== "string") break
          if (
            part.type === "text" &&
            typeof part.text === "string" &&
            typeof part.messageID === "string"
          ) {
            const byPart = textParts.get(part.messageID) || new Map()
            byPart.set(typeof part.id === "string" ? part.id : part.messageID, part.text)
            textParts.set(part.messageID, byPart)
            break
          }
          if (part.type === "tool") {
            handleTool(part)
          }
          break
        }
        case "session.idle": {
          const sessionID = properties.sessionID
          if (typeof sessionID !== "string") break
          record(sessionID, "turn_completed", { reason: "session.idle" }, null)
          break
        }
        default:
          break
      }
    },
  }
}

export const AgentVaultCapture = plugin
export default plugin
`;
