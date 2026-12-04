import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { DatabaseInfoDto, DatabaseIntegrityDto } from '../channels';
import { getSchemaVersion, MIGRATIONS, runMigrations, type Migration } from './migrations';
import { AgentInstancesRepository } from './repositories/agent-instances';
import { AgentsRepository } from './repositories/agents';
import { CaptureSourcesRepository } from './repositories/capture-sources';
import { CodeChangesRepository } from './repositories/code-changes';
import { CodeIntelligenceRepository } from './repositories/code-intelligence';
import { ConversationEventsRepository } from './repositories/conversation-events';
import { ExclusionsRepository } from './repositories/exclusions';
import { FileAttributionsRepository } from './repositories/file-attributions';
import { FileChangesRepository } from './repositories/file-changes';
import { FileSnapshotsRepository } from './repositories/file-snapshots';
import { MonitoredDirectoriesRepository } from './repositories/monitored-directories';
import { ProjectsRepository } from './repositories/projects';
import { PromptExecutionContextsRepository } from './repositories/prompt-execution-contexts';
import { PromptFileCandidatesRepository } from './repositories/prompt-file-candidates';
import { PromptsRepository } from './repositories/prompts';
import { SessionsRepository } from './repositories/sessions';
import { SettingsRepository } from './repositories/settings';
import { StatsRepository } from './repositories/stats';
import type { SqliteDatabase } from './types';

export interface DatabaseServiceOptions {
  /** Overrides the migration list (used by tests). */
  migrations?: Migration[];
}

/**
 * Owns the single SQLite connection (main process only). Creates the
 * directory, enables WAL + foreign keys, applies migrations and exposes the
 * repository layer.
 */
export class DatabaseService {
  private readonly db: SqliteDatabase;
  readonly filePath: string;

  readonly projects: ProjectsRepository;
  readonly agents: AgentsRepository;
  readonly agentInstances: AgentInstancesRepository;
  readonly sessions: SessionsRepository;
  readonly prompts: PromptsRepository;
  readonly fileChanges: FileChangesRepository;
  readonly codeChanges: CodeChangesRepository;
  readonly codeIntelligence: CodeIntelligenceRepository;
  readonly monitoredDirectories: MonitoredDirectoriesRepository;
  readonly exclusions: ExclusionsRepository;
  readonly settings: SettingsRepository;
  readonly stats: StatsRepository;
  readonly captureSources: CaptureSourcesRepository;
  readonly conversationEvents: ConversationEventsRepository;
  readonly promptFileCandidates: PromptFileCandidatesRepository;
  readonly promptContexts: PromptExecutionContextsRepository;
  readonly fileAttributions: FileAttributionsRepository;
  readonly fileSnapshots: FileSnapshotsRepository;

  constructor(filePath: string, options: DatabaseServiceOptions = {}) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    this.db = new Database(filePath);
    try {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('foreign_keys = ON');
      this.db.pragma('synchronous = NORMAL');
      this.db.pragma('busy_timeout = 5000');

      const foreignKeys = this.db.pragma('foreign_keys', { simple: true });
      if (foreignKeys !== 1) {
        throw new Error('SQLite foreign key enforcement could not be enabled.');
      }

      runMigrations(this.db, options.migrations ?? MIGRATIONS);
    } catch (error) {
      this.db.close();
      throw error;
    }

    this.projects = new ProjectsRepository(this.db);
    this.agents = new AgentsRepository(this.db);
    this.agentInstances = new AgentInstancesRepository(this.db);
    this.sessions = new SessionsRepository(this.db);
    this.prompts = new PromptsRepository(this.db);
    this.fileChanges = new FileChangesRepository(this.db);
    this.codeChanges = new CodeChangesRepository(this.db);
    this.codeIntelligence = new CodeIntelligenceRepository(this.db);
    this.monitoredDirectories = new MonitoredDirectoriesRepository(this.db);
    this.exclusions = new ExclusionsRepository(this.db);
    this.settings = new SettingsRepository(this.db);
    this.stats = new StatsRepository(this.db, this.sessions, this.fileChanges);
    this.captureSources = new CaptureSourcesRepository(this.db);
    this.conversationEvents = new ConversationEventsRepository(this.db);
    this.promptFileCandidates = new PromptFileCandidatesRepository(this.db);
    this.promptContexts = new PromptExecutionContextsRepository(this.db);
    this.fileAttributions = new FileAttributionsRepository(this.db);
    this.fileSnapshots = new FileSnapshotsRepository(this.db);
  }

  get connection(): SqliteDatabase {
    return this.db;
  }

  get schemaVersion(): number {
    return getSchemaVersion(this.db);
  }

  getInfo(): DatabaseInfoDto {
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(this.filePath).size;
    } catch {
      sizeBytes = 0;
    }
    return {
      path: this.filePath,
      schemaVersion: this.schemaVersion,
      sizeBytes,
    };
  }

  integrityCheck(): DatabaseIntegrityDto {
    try {
      const rows = this.db.pragma('quick_check') as Array<Record<string, unknown>>;
      const results = rows.map((row) => String(Object.values(row)[0] ?? ''));
      const detail = results.join('; ') || 'quick_check returned no rows';
      return { ok: results.length === 1 && detail.toLowerCase() === 'ok', detail };
    } catch (error) {
      return {
        ok: false,
        detail: (error instanceof Error ? error.message : String(error)).slice(0, 300),
      };
    }
  }

  close(): void {
    if (this.db.open) {
      this.db.close();
    }
  }
}
