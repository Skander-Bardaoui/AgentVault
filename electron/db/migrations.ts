import type { Database as SqliteDatabase } from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: (db: SqliteDatabase) => void;
}

export interface MigrationResult {
  fromVersion: number;
  toVersion: number;
  applied: number[];
}

const INITIAL_SCHEMA_SQL = `
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  absolute_path TEXT NOT NULL UNIQUE CHECK (length(trim(absolute_path)) > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_activity_at TEXT
);

CREATE INDEX idx_projects_last_activity ON projects(last_activity_at DESC);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  type TEXT NOT NULL CHECK (length(trim(type)) > 0),
  executable_path TEXT,
  detection_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (detection_status IN ('detected', 'not_detected', 'unknown')),
  integration_status TEXT NOT NULL DEFAULT 'not_integrated'
    CHECK (integration_status IN ('integrated', 'pending_setup', 'not_integrated')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (name, type)
);

CREATE INDEX idx_agents_integration ON agents(integration_status);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  working_directory TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'idle', 'completed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX idx_sessions_project ON sessions(project_id);
CREATE INDEX idx_sessions_agent ON sessions(agent_id);
CREATE INDEX idx_sessions_started ON sessions(started_at DESC);
CREATE INDEX idx_sessions_status ON sessions(status);

CREATE TABLE prompts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  prompt_text TEXT NOT NULL,
  response_text TEXT,
  sequence_number INTEGER NOT NULL CHECK (sequence_number >= 1),
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'failed', 'cancelled')),
  sent_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (session_id, sequence_number),
  CHECK (completed_at IS NULL OR completed_at >= sent_at)
);

CREATE INDEX idx_prompts_session ON prompts(session_id, sequence_number);
CREATE INDEX idx_prompts_sent ON prompts(sent_at DESC);

CREATE TABLE file_changes (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  prompt_id TEXT REFERENCES prompts(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  file_path TEXT NOT NULL CHECK (length(trim(file_path)) > 0),
  operation TEXT NOT NULL CHECK (operation IN ('created', 'modified', 'deleted', 'renamed')),
  change_source TEXT NOT NULL DEFAULT 'unknown'
    CHECK (change_source IN ('agent', 'manual', 'unknown')),
  old_content_hash TEXT,
  new_content_hash TEXT,
  timestamp TEXT NOT NULL
);

CREATE INDEX idx_file_changes_timestamp ON file_changes(timestamp DESC);
CREATE INDEX idx_file_changes_project ON file_changes(project_id);
CREATE INDEX idx_file_changes_session ON file_changes(session_id);
CREATE INDEX idx_file_changes_prompt ON file_changes(prompt_id);
CREATE INDEX idx_file_changes_operation ON file_changes(operation);
CREATE INDEX idx_file_changes_source ON file_changes(change_source);

CREATE TABLE code_changes (
  id TEXT PRIMARY KEY,
  file_change_id TEXT NOT NULL REFERENCES file_changes(id) ON DELETE CASCADE,
  symbol_name TEXT NOT NULL CHECK (length(trim(symbol_name)) > 0),
  symbol_type TEXT NOT NULL CHECK (symbol_type IN ('function', 'method', 'class', 'interface')),
  change_type TEXT NOT NULL CHECK (change_type IN ('added', 'modified', 'deleted')),
  old_code TEXT,
  new_code TEXT
);

CREATE INDEX idx_code_changes_file_change ON code_changes(file_change_id);

CREATE TABLE monitoring_exclusions (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL UNIQUE CHECK (length(trim(path)) > 0),
  exclusion_type TEXT NOT NULL DEFAULT 'glob'
    CHECK (exclusion_type IN ('directory', 'file', 'glob')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
`;

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial-schema',
    up: (db) => {
      db.exec(INITIAL_SCHEMA_SQL);
    },
  },
  {
    version: 2,
    name: 'global-monitoring',
    up: (db) => {
      db.exec(`
        CREATE TABLE monitored_directories (
          id TEXT PRIMARY KEY,
          path TEXT NOT NULL UNIQUE CHECK (length(trim(path)) > 0),
          added_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );

        ALTER TABLE file_changes ADD COLUMN previous_file_path TEXT;

        CREATE INDEX idx_file_changes_file_path ON file_changes(file_path);
      `);
    },
  },
  {
    version: 3,
    name: 'agent-detection',
    up: (db) => {
      db.exec(`
        ALTER TABLE agents ADD COLUMN agent_key TEXT;
        ALTER TABLE agents ADD COLUMN detection_method TEXT;
        ALTER TABLE agents ADD COLUMN first_detected_at TEXT;
        ALTER TABLE agents ADD COLUMN last_detected_at TEXT;

        CREATE UNIQUE INDEX idx_agents_agent_key
          ON agents(agent_key) WHERE agent_key IS NOT NULL;

        CREATE TABLE agent_instances (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
          process_id INTEGER NOT NULL CHECK (process_id > 0),
          process_name TEXT NOT NULL CHECK (length(trim(process_name)) > 0),
          executable_path TEXT,
          working_directory TEXT,
          parent_process_id INTEGER,
          process_started_at TEXT NOT NULL,
          detection_method TEXT NOT NULL,
          first_detected_at TEXT NOT NULL,
          last_detected_at TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'running'
            CHECK (status IN ('running', 'stopped')),
          stopped_at TEXT,
          UNIQUE (agent_id, process_id, process_started_at)
        );

        CREATE INDEX idx_agent_instances_agent_status
          ON agent_instances(agent_id, status);
        CREATE INDEX idx_agent_instances_status_detected
          ON agent_instances(status, last_detected_at DESC);
      `);
    },
  },
  {
    version: 5,
    name: 'prompt-file-correlation',
    up: (db) => {
      db.exec(`
        ALTER TABLE conversation_events ADD COLUMN file_path TEXT;

        CREATE INDEX idx_conversation_events_file_path
          ON conversation_events(file_path, occurred_at)
          WHERE file_path IS NOT NULL;

        CREATE TABLE prompt_execution_contexts (
          id TEXT PRIMARY KEY,
          prompt_id TEXT NOT NULL UNIQUE REFERENCES prompts(id) ON DELETE CASCADE,
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          agent_instance_id TEXT REFERENCES agent_instances(id) ON DELETE SET NULL,
          working_directory TEXT NOT NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          status TEXT NOT NULL DEFAULT 'active'
            CHECK (status IN ('active', 'completed', 'interrupted')),
          started_at TEXT NOT NULL,
          response_completed_at TEXT,
          closed_at TEXT,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          CHECK (closed_at IS NULL OR closed_at >= started_at)
        );

        CREATE INDEX idx_prompt_contexts_status
          ON prompt_execution_contexts(status, started_at DESC);
        CREATE INDEX idx_prompt_contexts_session
          ON prompt_execution_contexts(session_id, started_at ASC);
        CREATE INDEX idx_prompt_contexts_window
          ON prompt_execution_contexts(started_at ASC, closed_at ASC);

        CREATE TABLE file_change_attributions (
          id TEXT PRIMARY KEY,
          file_change_id TEXT NOT NULL UNIQUE REFERENCES file_changes(id) ON DELETE CASCADE,
          prompt_id TEXT REFERENCES prompts(id) ON DELETE SET NULL,
          session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
          confidence TEXT NOT NULL
            CHECK (confidence IN ('high', 'medium', 'low', 'unattributed')),
          evidence_json TEXT NOT NULL DEFAULT '[]',
          association_method TEXT NOT NULL,
          correlation_timestamp TEXT NOT NULL,
          is_manual INTEGER NOT NULL DEFAULT 0 CHECK (is_manual IN (0, 1)),
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );

        CREATE INDEX idx_file_attributions_prompt
          ON file_change_attributions(prompt_id, correlation_timestamp ASC);
        CREATE INDEX idx_file_attributions_session
          ON file_change_attributions(session_id, correlation_timestamp ASC);
        CREATE INDEX idx_file_attributions_confidence
          ON file_change_attributions(confidence, correlation_timestamp DESC);

        CREATE TABLE file_snapshots (
          id TEXT PRIMARY KEY,
          file_change_id TEXT NOT NULL REFERENCES file_changes(id) ON DELETE CASCADE,
          phase TEXT NOT NULL CHECK (phase IN ('before', 'after')),
          status TEXT NOT NULL CHECK (status IN (
            'stored', 'missing', 'skipped', 'binary', 'too_large', 'sensitive',
            'excluded', 'unreadable'
          )),
          sha256 TEXT,
          size_bytes INTEGER,
          storage_path TEXT,
          source TEXT NOT NULL DEFAULT 'filesystem',
          reason TEXT,
          captured_at TEXT NOT NULL,
          UNIQUE (file_change_id, phase)
        );

        CREATE INDEX idx_file_snapshots_file_change
          ON file_snapshots(file_change_id, phase);
        CREATE INDEX idx_file_snapshots_sha
          ON file_snapshots(sha256)
          WHERE sha256 IS NOT NULL;

        INSERT OR IGNORE INTO prompt_execution_contexts
          (id, prompt_id, session_id, agent_instance_id, working_directory, project_id,
           status, started_at, response_completed_at, closed_at, created_at, updated_at)
        SELECT
          lower(hex(randomblob(16))),
          pr.id,
          pr.session_id,
          s.agent_instance_id,
          s.working_directory,
          s.project_id,
          CASE WHEN pr.status = 'in_progress' THEN 'interrupted' ELSE 'completed' END,
          pr.sent_at,
          pr.completed_at,
          COALESCE(pr.completed_at, s.last_captured_at, pr.sent_at),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        FROM prompts pr
        JOIN sessions s ON s.id = pr.session_id;

        INSERT OR IGNORE INTO file_change_attributions
          (id, file_change_id, prompt_id, session_id, confidence, evidence_json,
           association_method, correlation_timestamp, is_manual, created_at, updated_at)
        SELECT
          lower(hex(randomblob(16))),
          fc.id,
          fc.prompt_id,
          fc.session_id,
          'high',
          '["direct_prompt_link"]',
          'legacy_direct_prompt_link',
          fc.timestamp,
          0,
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        FROM file_changes fc
        WHERE fc.prompt_id IS NOT NULL;
      `);
    },
  },
  {
    version: 6,
    name: 'code-intelligence',
    up: (db) => {
      db.exec(`
        CREATE TABLE file_analyses (
          id TEXT PRIMARY KEY,
          file_change_id TEXT NOT NULL UNIQUE REFERENCES file_changes(id) ON DELETE CASCADE,
          language TEXT NOT NULL CHECK (language IN (
            'javascript', 'typescript', 'tsx', 'python', 'php',
            'java', 'csharp', 'go', 'rust'
          )),
          analyzer TEXT NOT NULL DEFAULT 'tree-sitter-wasm',
          status TEXT NOT NULL CHECK (status IN (
            'analyzed', 'unchanged', 'skipped', 'unsupported', 'error'
          )),
          detail TEXT,
          before_sha256 TEXT,
          after_sha256 TEXT,
          imports_added_json TEXT NOT NULL DEFAULT '[]',
          imports_removed_json TEXT NOT NULL DEFAULT '[]',
          syntax_error_count INTEGER NOT NULL DEFAULT 0
            CHECK (syntax_error_count >= 0),
          symbol_count INTEGER NOT NULL DEFAULT 0 CHECK (symbol_count >= 0),
          duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
          analyzed_at TEXT NOT NULL,
          attribution_confidence TEXT NOT NULL DEFAULT 'unattributed'
            CHECK (attribution_confidence IN ('high', 'medium', 'low', 'unattributed')),
          attribution_is_manual INTEGER NOT NULL DEFAULT 0
            CHECK (attribution_is_manual IN (0, 1)),
          attribution_source TEXT NOT NULL DEFAULT 'none'
            CHECK (attribution_source IN ('inherited', 'manual', 'unattributed', 'none')),
          prompt_id TEXT REFERENCES prompts(id) ON DELETE SET NULL,
          session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
          agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
          evidence_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );

        CREATE INDEX idx_file_analyses_status
          ON file_analyses(status, analyzed_at DESC);
        CREATE INDEX idx_file_analyses_language
          ON file_analyses(language, analyzed_at DESC);
        CREATE INDEX idx_file_analyses_prompt
          ON file_analyses(prompt_id, analyzed_at DESC)
          WHERE prompt_id IS NOT NULL;

        CREATE TABLE code_symbol_changes (
          id TEXT PRIMARY KEY,
          file_analysis_id TEXT NOT NULL REFERENCES file_analyses(id) ON DELETE CASCADE,
          file_change_id TEXT NOT NULL REFERENCES file_changes(id) ON DELETE CASCADE,
          language TEXT NOT NULL CHECK (language IN (
            'javascript', 'typescript', 'tsx', 'python', 'php',
            'java', 'csharp', 'go', 'rust'
          )),
          symbol_name TEXT NOT NULL CHECK (length(trim(symbol_name)) > 0),
          symbol_type TEXT NOT NULL CHECK (symbol_type IN (
            'function', 'method', 'class', 'interface', 'type', 'enum', 'constructor', 'other'
          )),
          parent_symbol TEXT,
          parent_stable_identifier TEXT,
          stable_identifier TEXT NOT NULL CHECK (length(trim(stable_identifier)) > 0),
          change_type TEXT NOT NULL CHECK (change_type IN ('added', 'modified', 'deleted')),
          old_signature TEXT,
          new_signature TEXT,
          old_code TEXT,
          new_code TEXT,
          old_start_line INTEGER CHECK (old_start_line IS NULL OR old_start_line >= 1),
          old_end_line INTEGER CHECK (old_end_line IS NULL OR old_end_line >= 1),
          new_start_line INTEGER CHECK (new_start_line IS NULL OR new_start_line >= 1),
          new_end_line INTEGER CHECK (new_end_line IS NULL OR new_end_line >= 1),
          signature_changed INTEGER NOT NULL DEFAULT 0
            CHECK (signature_changed IN (0, 1)),
          body_changed INTEGER NOT NULL DEFAULT 0
            CHECK (body_changed IN (0, 1)),
          prompt_id TEXT REFERENCES prompts(id) ON DELETE SET NULL,
          session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
          agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
          attribution_confidence TEXT NOT NULL DEFAULT 'unattributed'
            CHECK (attribution_confidence IN ('high', 'medium', 'low', 'unattributed')),
          attribution_is_manual INTEGER NOT NULL DEFAULT 0
            CHECK (attribution_is_manual IN (0, 1)),
          attribution_source TEXT NOT NULL DEFAULT 'none'
            CHECK (attribution_source IN ('inherited', 'manual', 'unattributed', 'none')),
          evidence_json TEXT NOT NULL DEFAULT '[]',
          analyzed_at TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          UNIQUE (file_analysis_id, stable_identifier)
        );

        CREATE INDEX idx_symbol_changes_file_change
          ON code_symbol_changes(file_change_id, new_start_line, old_start_line);
        CREATE INDEX idx_symbol_changes_change_type
          ON code_symbol_changes(change_type, analyzed_at DESC);
        CREATE INDEX idx_symbol_changes_symbol_type
          ON code_symbol_changes(symbol_type, change_type);
        CREATE INDEX idx_symbol_changes_prompt
          ON code_symbol_changes(prompt_id, analyzed_at DESC)
          WHERE prompt_id IS NOT NULL;
        CREATE INDEX idx_symbol_changes_session
          ON code_symbol_changes(session_id, analyzed_at DESC)
          WHERE session_id IS NOT NULL;
        CREATE INDEX idx_symbol_changes_agent
          ON code_symbol_changes(agent_id, analyzed_at DESC)
          WHERE agent_id IS NOT NULL;
        CREATE INDEX idx_symbol_changes_language
          ON code_symbol_changes(language, analyzed_at DESC);

        CREATE TABLE code_analysis_cache (
          sha256 TEXT NOT NULL,
          language TEXT NOT NULL,
          size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
          symbols_json TEXT NOT NULL,
          imports_json TEXT NOT NULL DEFAULT '[]',
          syntax_error_count INTEGER NOT NULL DEFAULT 0
            CHECK (syntax_error_count >= 0),
          extracted_at TEXT NOT NULL,
          PRIMARY KEY (sha256, language)
        );

        CREATE INDEX idx_code_analysis_cache_extracted
          ON code_analysis_cache(extracted_at DESC);
      `);
    },
  },
  {
    version: 7,
    name: 'file-change-count-indexes',
    up: (db) => {
      db.exec(`
        CREATE INDEX idx_symbol_changes_file_change_type
          ON code_symbol_changes(file_change_id, change_type);
        CREATE INDEX idx_code_changes_file_change_type
          ON code_changes(file_change_id, change_type);
      `);
    },
  },
  {
    version: 4,
    name: 'conversation-capture',
    up: (db) => {
      db.exec(`
        ALTER TABLE sessions ADD COLUMN external_session_id TEXT;
        ALTER TABLE sessions ADD COLUMN agent_instance_id TEXT
          REFERENCES agent_instances(id) ON DELETE SET NULL;
        ALTER TABLE sessions ADD COLUMN capture_source TEXT NOT NULL DEFAULT 'none'
          CHECK (capture_source IN ('none', 'session_log', 'plugin_spool'));
        ALTER TABLE sessions ADD COLUMN capture_completeness TEXT NOT NULL DEFAULT 'unknown'
          CHECK (capture_completeness IN ('unknown', 'none', 'partial', 'complete'));
        ALTER TABLE sessions ADD COLUMN last_captured_at TEXT;

        CREATE UNIQUE INDEX idx_sessions_external
          ON sessions(agent_id, external_session_id)
          WHERE external_session_id IS NOT NULL;
        CREATE INDEX idx_sessions_capture_source ON sessions(capture_source);
        CREATE INDEX idx_sessions_last_captured ON sessions(last_captured_at DESC);

        ALTER TABLE prompts ADD COLUMN external_prompt_id TEXT;
        ALTER TABLE prompts ADD COLUMN response_started_at TEXT;
        ALTER TABLE prompts ADD COLUMN tool_event_count INTEGER NOT NULL DEFAULT 0
          CHECK (tool_event_count >= 0);
        ALTER TABLE prompts ADD COLUMN capture_source TEXT NOT NULL DEFAULT 'none'
          CHECK (capture_source IN ('none', 'session_log', 'plugin_spool'));
        ALTER TABLE prompts ADD COLUMN capture_completeness TEXT NOT NULL DEFAULT 'unknown'
          CHECK (capture_completeness IN ('unknown', 'none', 'partial', 'complete'));

        CREATE UNIQUE INDEX idx_prompts_external
          ON prompts(session_id, external_prompt_id)
          WHERE external_prompt_id IS NOT NULL;
        CREATE INDEX idx_prompts_response_started ON prompts(response_started_at);

        CREATE TABLE capture_sources (
          source_key TEXT PRIMARY KEY,
          agent_key TEXT NOT NULL,
          source_kind TEXT NOT NULL
            CHECK (source_kind IN ('session_log', 'plugin_spool')),
          path TEXT,
          byte_offset INTEGER NOT NULL DEFAULT 0 CHECK (byte_offset >= 0),
          state_json TEXT,
          last_event_at TEXT,
          last_scanned_at TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX idx_capture_sources_agent ON capture_sources(agent_key);

        CREATE TABLE conversation_events (
          id TEXT PRIMARY KEY,
          agent_key TEXT NOT NULL,
          event_key TEXT NOT NULL,
          event_type TEXT NOT NULL CHECK (event_type IN (
            'SESSION_STARTED',
            'SESSION_UPDATED',
            'SESSION_ENDED',
            'USER_PROMPT',
            'ASSISTANT_RESPONSE',
            'ASSISTANT_RESPONSE_COMPLETED',
            'TOOL_STARTED',
            'TOOL_COMPLETED',
            'CAPTURE_ERROR'
          )),
          session_external_id TEXT,
          prompt_external_id TEXT,
          session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
          prompt_id TEXT REFERENCES prompts(id) ON DELETE CASCADE,
          tool_name TEXT,
          detail TEXT,
          occurred_at TEXT NOT NULL,
          received_at TEXT NOT NULL,
          UNIQUE (agent_key, event_key)
        );

        CREATE INDEX idx_conversation_events_session
          ON conversation_events(session_id, occurred_at ASC);
        CREATE INDEX idx_conversation_events_prompt
          ON conversation_events(prompt_id, occurred_at ASC);
        CREATE INDEX idx_conversation_events_agent_type
          ON conversation_events(agent_key, event_type, occurred_at DESC);

        CREATE TABLE prompt_file_candidates (
          id TEXT PRIMARY KEY,
          prompt_id TEXT NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          file_change_id TEXT NOT NULL REFERENCES file_changes(id) ON DELETE CASCADE,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          file_path TEXT NOT NULL CHECK (length(trim(file_path)) > 0),
          event_timestamp TEXT NOT NULL,
          confidence TEXT NOT NULL CHECK (confidence IN ('low', 'medium', 'high')),
          association_method TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          UNIQUE (prompt_id, file_change_id)
        );

        CREATE INDEX idx_prompt_file_candidates_prompt
          ON prompt_file_candidates(prompt_id, event_timestamp ASC);
        CREATE INDEX idx_prompt_file_candidates_session
          ON prompt_file_candidates(session_id, event_timestamp ASC);
      `);
    },
  },
  {
    version: 8,
    name: 'session-delta-tracking',
    up: (db) => {
      db.exec(`
        ALTER TABLE prompts ADD COLUMN updated_at TEXT;
        UPDATE prompts
           SET updated_at = COALESCE(completed_at, response_started_at, sent_at);

        CREATE INDEX idx_prompts_session_updated
          ON prompts(session_id, updated_at);
        CREATE INDEX idx_file_attributions_session_updated
          ON file_change_attributions(session_id, updated_at);
        CREATE INDEX idx_prompt_candidates_session_created
          ON prompt_file_candidates(session_id, created_at);
        CREATE INDEX idx_conversation_events_session_received
          ON conversation_events(session_id, received_at);
        CREATE INDEX idx_prompt_contexts_session_updated
          ON prompt_execution_contexts(session_id, updated_at);
        CREATE INDEX idx_file_snapshots_captured
          ON file_snapshots(captured_at);
      `);
    },
  },
];

function validateMigrations(migrations: Migration[]): void {
  const seen = new Set<number>();
  for (const migration of migrations) {
    if (!Number.isInteger(migration.version) || migration.version <= 0) {
      throw new Error(`Invalid migration version: ${String(migration.version)}`);
    }
    if (seen.has(migration.version)) {
      throw new Error(`Duplicate migration version: ${migration.version}`);
    }
    seen.add(migration.version);
  }
}

export function getSchemaVersion(db: SqliteDatabase): number {
  const value = db.pragma('user_version', { simple: true });
  return typeof value === 'number' ? value : 0;
}

/**
 * Applies all pending migrations in ascending order. Each migration runs in its
 * own transaction; a failure rolls back that migration and leaves the recorded
 * schema version unchanged.
 */
export function runMigrations(
  db: SqliteDatabase,
  migrations: Migration[] = MIGRATIONS,
): MigrationResult {
  validateMigrations(migrations);

  const fromVersion = getSchemaVersion(db);
  const pending = migrations
    .filter((migration) => migration.version > fromVersion)
    .sort((a, b) => a.version - b.version);

  const applied: number[] = [];
  for (const migration of pending) {
    db.transaction(() => {
      migration.up(db);
      // user_version does not support bound parameters; version is validated above.
      db.pragma(`user_version = ${migration.version}`);
    })();
    applied.push(migration.version);
  }

  return { fromVersion, toVersion: getSchemaVersion(db), applied };
}
