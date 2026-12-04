import type { AgentActivityDto, DashboardStatsDto } from '../../channels';
import { startOfUtcDayIso } from '../time';
import type { SqliteDatabase } from '../types';
import type { FileChangesRepository } from './file-changes';
import type { SessionsRepository } from './sessions';

interface TotalsRow {
  total_sessions: number;
  sessions_today: number;
  active_sessions: number;
  total_prompts: number;
  total_responses: number;
  captured_sessions: number;
  tracked_projects: number;
  total_file_changes: number;
  files_changed_today: number;
  analyzed_files: number;
  functions_added: number;
  functions_modified: number;
  functions_deleted: number;
}

interface AgentActivityRow {
  agent_id: string;
  name: string;
  session_count: number;
  prompt_count: number;
}

export class StatsRepository {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly sessions: SessionsRepository,
    private readonly fileChanges: FileChangesRepository,
  ) {}

  dashboard(): DashboardStatsDto {
    const dayStart = startOfUtcDayIso();
    const totals = this.db
      .prepare<[string, string], TotalsRow>(
        `SELECT
           (SELECT COUNT(*) FROM sessions) AS total_sessions,
           (SELECT COUNT(*) FROM sessions WHERE started_at >= ?) AS sessions_today,
           (SELECT COUNT(*) FROM sessions WHERE status = 'active') AS active_sessions,
           (SELECT COUNT(*) FROM prompts) AS total_prompts,
           (SELECT COUNT(*) FROM prompts
             WHERE response_text IS NOT NULL AND length(response_text) > 0) AS total_responses,
           (SELECT COUNT(*) FROM sessions WHERE capture_source != 'none') AS captured_sessions,
           (SELECT COUNT(*) FROM projects) AS tracked_projects,
           (SELECT COUNT(*) FROM file_changes) AS total_file_changes,
           (SELECT COUNT(*) FROM file_changes WHERE timestamp >= ?) AS files_changed_today,
           (SELECT COUNT(*) FROM file_analyses
             WHERE status IN ('analyzed', 'unchanged')) AS analyzed_files,
           (SELECT COUNT(*) FROM code_symbol_changes
             WHERE change_type = 'added'
               AND symbol_type IN ('function', 'method')) AS functions_added,
           (SELECT COUNT(*) FROM code_symbol_changes
             WHERE change_type = 'modified'
               AND symbol_type IN ('function', 'method')) AS functions_modified,
           (SELECT COUNT(*) FROM code_symbol_changes
             WHERE change_type = 'deleted'
               AND symbol_type IN ('function', 'method')) AS functions_deleted`,
      )
      .get(dayStart, dayStart);

    const totalSessions = totals?.total_sessions ?? 0;
    const totalPrompts = totals?.total_prompts ?? 0;

    const agentActivity: AgentActivityDto[] = this.db
      .prepare<[], AgentActivityRow>(
        `SELECT a.id AS agent_id, a.name,
                COUNT(DISTINCT s.id) AS session_count,
                COUNT(pr.id) AS prompt_count
         FROM agents a
         JOIN sessions s ON s.agent_id = a.id
         LEFT JOIN prompts pr ON pr.session_id = s.id
         GROUP BY a.id, a.name
         ORDER BY session_count DESC, a.name ASC
         LIMIT 5`,
      )
      .all()
      .map((row) => ({
        agentId: row.agent_id,
        name: row.name,
        sessionCount: row.session_count,
        promptCount: row.prompt_count,
        percent: totalSessions > 0 ? Math.round((row.session_count / totalSessions) * 100) : 0,
      }));

    return {
      totalSessions,
      sessionsToday: totals?.sessions_today ?? 0,
      activeSessions: totals?.active_sessions ?? 0,
      totalPrompts,
      totalResponses: totals?.total_responses ?? 0,
      capturedSessions: totals?.captured_sessions ?? 0,
      averagePromptsPerSession:
        totalSessions > 0 ? Math.round((totalPrompts / totalSessions) * 10) / 10 : 0,
      trackedProjects: totals?.tracked_projects ?? 0,
      totalFileChanges: totals?.total_file_changes ?? 0,
      filesChangedToday: totals?.files_changed_today ?? 0,
      analyzedFiles: totals?.analyzed_files ?? 0,
      functionsAdded: totals?.functions_added ?? 0,
      functionsModified: totals?.functions_modified ?? 0,
      functionsDeleted: totals?.functions_deleted ?? 0,
      driveHints: this.driveHints(),
      recentSessions: this.sessions.list({ limit: 5, offset: 0 }),
      recentFileChanges: this.fileChanges.list({ limit: 5, offset: 0 }),
      agentActivity,
    };
  }

  private driveHints(): string[] {
    const rows = this.db
      .prepare<[], { absolute_path: string }>('SELECT absolute_path FROM projects')
      .all();
    const drives = new Set<string>();
    for (const row of rows) {
      const match = /^([A-Za-z]):[\\/]/.exec(row.absolute_path);
      if (match) {
        drives.add(`${match[1].toUpperCase()}:\\`);
      }
    }
    return [...drives].sort();
  }
}
