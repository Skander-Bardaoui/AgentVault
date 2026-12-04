import type { CaptureSourceRecord } from '../models';
import { nowIso } from '../time';
import type { SqliteDatabase } from '../types';

interface CaptureSourceRow {
  source_key: string;
  agent_key: string;
  source_kind: string;
  path: string | null;
  byte_offset: number;
  state_json: string | null;
  last_event_at: string | null;
  last_scanned_at: string | null;
  updated_at: string;
}

function mapRow(row: CaptureSourceRow): CaptureSourceRecord {
  return {
    sourceKey: row.source_key,
    agentKey: row.agent_key,
    sourceKind: row.source_kind === 'plugin_spool' ? 'plugin_spool' : 'session_log',
    path: row.path,
    byteOffset: row.byte_offset,
    stateJson: row.state_json,
    lastEventAt: row.last_event_at,
    lastScannedAt: row.last_scanned_at,
    updatedAt: row.updated_at,
  };
}

export class CaptureSourcesRepository {
  constructor(private readonly db: SqliteDatabase) {}

  get(sourceKey: string): CaptureSourceRecord | null {
    const row = this.db
      .prepare<[string], CaptureSourceRow>('SELECT * FROM capture_sources WHERE source_key = ?')
      .get(sourceKey);
    return row ? mapRow(row) : null;
  }

  listByAgent(agentKey: string): CaptureSourceRecord[] {
    return this.db
      .prepare<[string], CaptureSourceRow>(
        'SELECT * FROM capture_sources WHERE agent_key = ? ORDER BY source_key ASC',
      )
      .all(agentKey)
      .map(mapRow);
  }

  listAll(): CaptureSourceRecord[] {
    return this.db
      .prepare<[], CaptureSourceRow>('SELECT * FROM capture_sources ORDER BY source_key ASC')
      .all()
      .map(mapRow);
  }

  save(record: CaptureSourceRecord): void {
    this.db
      .prepare(
        `INSERT INTO capture_sources
           (source_key, agent_key, source_kind, path, byte_offset, state_json,
            last_event_at, last_scanned_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_key) DO UPDATE SET
           agent_key = excluded.agent_key,
           source_kind = excluded.source_kind,
           path = excluded.path,
           byte_offset = excluded.byte_offset,
           state_json = excluded.state_json,
           last_event_at = COALESCE(excluded.last_event_at, capture_sources.last_event_at),
           last_scanned_at = excluded.last_scanned_at,
           updated_at = excluded.updated_at`,
      )
      .run(
        record.sourceKey,
        record.agentKey,
        record.sourceKind,
        record.path,
        record.byteOffset,
        record.stateJson,
        record.lastEventAt,
        record.lastScannedAt,
        record.updatedAt || nowIso(),
      );
  }

  delete(sourceKey: string): boolean {
    return this.db.prepare('DELETE FROM capture_sources WHERE source_key = ?').run(sourceKey)
      .changes > 0;
  }

  clearForAgent(agentKey: string): number {
    return this.db.prepare('DELETE FROM capture_sources WHERE agent_key = ?').run(agentKey)
      .changes;
  }
}
