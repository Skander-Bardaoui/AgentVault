import type {
  CodeSymbolChangeDto,
  FileAnalysisDto,
  FileChangeCodeCounts,
} from '../../channels';
import type {
  InheritedSymbolAttribution,
  NewCodeSymbolChange,
  NewFileAnalysis,
  PersistedFileChange,
} from '../models';
import { newId, nowIso } from '../time';
import type { SqliteDatabase } from '../types';
import {
  mapSymbolChangeRow,
  parseStringList,
  type CodeSymbolChangeRow,
  type FileAnalysisRow,
} from '../code-analysis-mappers';
import { parseEvidenceSources } from '../code-analysis-mappers';

const ANALYSIS_SELECT = `SELECT id, file_change_id, language, analyzer, status, detail,
  before_sha256, after_sha256, imports_added_json, imports_removed_json,
  syntax_error_count, symbol_count, duration_ms, analyzed_at,
  attribution_confidence, attribution_is_manual, attribution_source,
  prompt_id, session_id, agent_id, evidence_json
FROM file_analyses`;

const SYMBOL_SELECT = `SELECT cs.id, cs.file_analysis_id, cs.file_change_id, cs.language,
  cs.symbol_name, cs.symbol_type, cs.parent_symbol, cs.parent_stable_identifier,
  cs.stable_identifier, cs.change_type, cs.old_signature, cs.new_signature,
  cs.old_code, cs.new_code, cs.old_start_line, cs.old_end_line,
  cs.new_start_line, cs.new_end_line, cs.signature_changed, cs.body_changed,
  cs.prompt_id, cs.session_id, cs.agent_id, cs.attribution_confidence,
  cs.attribution_is_manual, cs.attribution_source, cs.evidence_json, cs.analyzed_at,
  a.name AS agent_name, s.title AS session_title,
  pr.sequence_number AS prompt_sequence_number
FROM code_symbol_changes cs
LEFT JOIN agents a ON a.id = cs.agent_id
LEFT JOIN sessions s ON s.id = cs.session_id
LEFT JOIN prompts pr ON pr.id = cs.prompt_id`;

function writeEvidence(sources: string[]): string {
  return JSON.stringify([...new Set(sources)]);
}

export class CodeIntelligenceRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getByFileChange(fileChangeId: string): FileAnalysisDto | null {
    const row = this.db
      .prepare<[string], FileAnalysisRow>(`${ANALYSIS_SELECT} WHERE file_change_id = ?`)
      .get(fileChangeId);
    if (!row) return null;
    const symbols = this.listSymbolChangesByFileChange(fileChangeId);
    const counts: FileChangeCodeCounts = { added: 0, modified: 0, deleted: 0 };
    for (const symbol of symbols) {
      counts[symbol.changeType] += 1;
    }
    return {
      id: row.id,
      fileChangeId: row.file_change_id,
      language: row.language as FileAnalysisDto['language'],
      analyzer: row.analyzer,
      status: row.status as FileAnalysisDto['status'],
      detail: row.detail,
      beforeSha256: row.before_sha256,
      afterSha256: row.after_sha256,
      importsAdded: parseStringList(row.imports_added_json),
      importsRemoved: parseStringList(row.imports_removed_json),
      syntaxErrorCount: row.syntax_error_count,
      symbolCount: row.symbol_count,
      durationMs: row.duration_ms,
      analyzedAt: row.analyzed_at,
      attributionConfidence: row.attribution_confidence as FileAnalysisDto['attributionConfidence'],
      attributionIsManual: row.attribution_is_manual === 1,
      attributionSource: row.attribution_source as FileAnalysisDto['attributionSource'],
      promptId: row.prompt_id,
      sessionId: row.session_id,
      agentId: row.agent_id,
      evidenceSources: parseEvidenceSources(row.evidence_json),
      counts,
      symbols,
    };
  }

  getStatus(fileChangeId: string): FileAnalysisDto['status'] | null {
    const row = this.db
      .prepare<[string], { status: string }>(
        'SELECT status FROM file_analyses WHERE file_change_id = ?',
      )
      .get(fileChangeId);
    return row ? (row.status as FileAnalysisDto['status']) : null;
  }

  listSymbolChangesByFileChange(fileChangeId: string): CodeSymbolChangeDto[] {
    return this.db
      .prepare<[string], CodeSymbolChangeRow>(
        `${SYMBOL_SELECT} WHERE cs.file_change_id = ?
         ORDER BY COALESCE(cs.new_start_line, cs.old_start_line) ASC, cs.rowid ASC`,
      )
      .all(fileChangeId)
      .map(mapSymbolChangeRow);
  }

  getSymbolChange(id: string): CodeSymbolChangeDto | null {
    const row = this.db
      .prepare<[string], CodeSymbolChangeRow>(`${SYMBOL_SELECT} WHERE cs.id = ?`)
      .get(id);
    return row ? mapSymbolChangeRow(row) : null;
  }

  persist(
    change: PersistedFileChange,
    analysis: NewFileAnalysis,
    symbols: NewCodeSymbolChange[],
  ): FileAnalysisDto {
    const analyzedAt = analysis.analyzedAt;
    const timestamp = nowIso();
    const uniqueSymbols: NewCodeSymbolChange[] = [];
    const seen = new Set<string>();
    for (const symbol of symbols) {
      if (seen.has(symbol.stableIdentifier)) continue;
      seen.add(symbol.stableIdentifier);
      uniqueSymbols.push(symbol);
    }

    const persist = this.db.transaction(() => {
      const existing = this.db
        .prepare<[string], { id: string }>(
          'SELECT id FROM file_analyses WHERE file_change_id = ?',
        )
        .get(change.id);
      const analysisId = existing?.id ?? newId();
      if (existing) {
        this.db
          .prepare(
            `UPDATE file_analyses SET
               language = ?, analyzer = ?, status = ?, detail = ?,
               before_sha256 = ?, after_sha256 = ?, imports_added_json = ?,
               imports_removed_json = ?, syntax_error_count = ?, symbol_count = ?,
               duration_ms = ?, analyzed_at = ?, attribution_confidence = ?,
               attribution_is_manual = ?, attribution_source = ?, prompt_id = ?,
               session_id = ?, agent_id = ?, evidence_json = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            analysis.language,
            analysis.analyzer,
            analysis.status,
            analysis.detail,
            analysis.beforeSha256,
            analysis.afterSha256,
            JSON.stringify(analysis.importsAdded),
            JSON.stringify(analysis.importsRemoved),
            analysis.syntaxErrorCount,
            uniqueSymbols.length,
            analysis.durationMs,
            analyzedAt,
            analysis.attribution.confidence,
            analysis.attribution.isManual ? 1 : 0,
            analysis.attribution.source,
            analysis.attribution.promptId,
            analysis.attribution.sessionId,
            analysis.attribution.agentId,
            writeEvidence(analysis.attribution.evidenceSources),
            timestamp,
            analysisId,
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO file_analyses
               (id, file_change_id, language, analyzer, status, detail,
                before_sha256, after_sha256, imports_added_json, imports_removed_json,
                syntax_error_count, symbol_count, duration_ms, analyzed_at,
                attribution_confidence, attribution_is_manual, attribution_source,
                prompt_id, session_id, agent_id, evidence_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            analysisId,
            change.id,
            analysis.language,
            analysis.analyzer,
            analysis.status,
            analysis.detail,
            analysis.beforeSha256,
            analysis.afterSha256,
            JSON.stringify(analysis.importsAdded),
            JSON.stringify(analysis.importsRemoved),
            analysis.syntaxErrorCount,
            uniqueSymbols.length,
            analysis.durationMs,
            analyzedAt,
            analysis.attribution.confidence,
            analysis.attribution.isManual ? 1 : 0,
            analysis.attribution.source,
            analysis.attribution.promptId,
            analysis.attribution.sessionId,
            analysis.attribution.agentId,
            writeEvidence(analysis.attribution.evidenceSources),
            timestamp,
            timestamp,
          );
      }

      this.db
        .prepare('DELETE FROM code_symbol_changes WHERE file_analysis_id = ?')
        .run(analysisId);

      const insert = this.db.prepare(
        `INSERT INTO code_symbol_changes
           (id, file_analysis_id, file_change_id, language, symbol_name, symbol_type,
            parent_symbol, parent_stable_identifier, stable_identifier, change_type,
            old_signature, new_signature, old_code, new_code,
            old_start_line, old_end_line, new_start_line, new_end_line,
            signature_changed, body_changed, prompt_id, session_id, agent_id,
            attribution_confidence, attribution_is_manual, attribution_source,
            evidence_json, analyzed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const evidence = writeEvidence(analysis.attribution.evidenceSources);
      for (const symbol of uniqueSymbols) {
        insert.run(
          newId(),
          analysisId,
          change.id,
          analysis.language,
          symbol.symbolName,
          symbol.symbolType,
          symbol.parentSymbol,
          symbol.parentStableIdentifier,
          symbol.stableIdentifier,
          symbol.changeType,
          symbol.oldSignature,
          symbol.newSignature,
          symbol.oldCode,
          symbol.newCode,
          symbol.oldStartLine,
          symbol.oldEndLine,
          symbol.newStartLine,
          symbol.newEndLine,
          symbol.signatureChanged ? 1 : 0,
          symbol.bodyChanged ? 1 : 0,
          analysis.attribution.promptId,
          analysis.attribution.sessionId,
          analysis.attribution.agentId,
          analysis.attribution.confidence,
          analysis.attribution.isManual ? 1 : 0,
          analysis.attribution.source,
          evidence,
          analyzedAt,
          timestamp,
          timestamp,
        );
      }
    });

    persist();
    const stored = this.getByFileChange(change.id);
    if (!stored) {
      throw new Error(`File analysis ${change.id} was not found after write`);
    }
    return stored;
  }

  updateAttribution(fileChangeId: string, attribution: InheritedSymbolAttribution): boolean {
    const timestamp = nowIso();
    const evidence = writeEvidence(attribution.evidenceSources);
    const update = this.db.transaction(() => {
      const result = this.db
        .prepare(
          `UPDATE file_analyses SET
             attribution_confidence = ?, attribution_is_manual = ?,
             attribution_source = ?, prompt_id = ?, session_id = ?, agent_id = ?,
             evidence_json = ?, updated_at = ?
           WHERE file_change_id = ?`,
        )
        .run(
          attribution.confidence,
          attribution.isManual ? 1 : 0,
          attribution.source,
          attribution.promptId,
          attribution.sessionId,
          attribution.agentId,
          evidence,
          timestamp,
          fileChangeId,
        );
      if (result.changes === 0) return false;
      this.db
        .prepare(
          `UPDATE code_symbol_changes SET
             attribution_confidence = ?, attribution_is_manual = ?,
             attribution_source = ?, prompt_id = ?, session_id = ?, agent_id = ?,
             evidence_json = ?, updated_at = ?
           WHERE file_change_id = ?`,
        )
        .run(
          attribution.confidence,
          attribution.isManual ? 1 : 0,
          attribution.source,
          attribution.promptId,
          attribution.sessionId,
          attribution.agentId,
          evidence,
          timestamp,
          fileChangeId,
        );
      return true;
    });
    return update() as boolean;
  }

  listUnanalyzedChanges(lookbackIso: string, limit: number): PersistedFileChange[] {
    return this.db
      .prepare<
        [string, number],
        {
          id: string;
          session_id: string | null;
          prompt_id: string | null;
          project_id: string | null;
          file_path: string;
          previous_file_path: string | null;
          operation: string;
          change_source: string;
          old_content_hash: string | null;
          new_content_hash: string | null;
          timestamp: string;
        }
      >(
        `SELECT fc.id, fc.session_id, fc.prompt_id, fc.project_id, fc.file_path,
                fc.previous_file_path, fc.operation, fc.change_source,
                fc.old_content_hash, fc.new_content_hash, fc.timestamp
         FROM file_changes fc
         LEFT JOIN file_analyses fa ON fa.file_change_id = fc.id
         WHERE fa.id IS NULL AND fc.timestamp >= ?
         ORDER BY fc.timestamp DESC
         LIMIT ?`,
      )
      .all(lookbackIso, limit)
      .map((row) => ({
        id: row.id,
        sessionId: row.session_id,
        promptId: row.prompt_id,
        projectId: row.project_id,
        filePath: row.file_path,
        previousFilePath: row.previous_file_path,
        operation: row.operation as PersistedFileChange['operation'],
        changeSource: row.change_source as PersistedFileChange['changeSource'],
        oldContentHash: row.old_content_hash,
        newContentHash: row.new_content_hash,
        timestamp: row.timestamp,
      }));
  }

  getCache(
    sha256: string,
    language: string,
  ): { symbolsJson: string; importsJson: string; syntaxErrorCount: number } | null {
    const row = this.db
      .prepare<
        [string, string],
        { symbols_json: string; imports_json: string; syntax_error_count: number }
      >(
        `SELECT symbols_json, imports_json, syntax_error_count
         FROM code_analysis_cache WHERE sha256 = ? AND language = ?`,
      )
      .get(sha256, language);
    return row
      ? {
          symbolsJson: row.symbols_json,
          importsJson: row.imports_json,
          syntaxErrorCount: row.syntax_error_count,
        }
      : null;
  }

  putCache(input: {
    sha256: string;
    language: string;
    sizeBytes: number;
    symbolsJson: string;
    importsJson: string;
    syntaxErrorCount: number;
    extractedAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO code_analysis_cache
           (sha256, language, size_bytes, symbols_json, imports_json,
            syntax_error_count, extracted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(sha256, language) DO UPDATE SET
           size_bytes = excluded.size_bytes,
           symbols_json = excluded.symbols_json,
           imports_json = excluded.imports_json,
           syntax_error_count = excluded.syntax_error_count,
           extracted_at = excluded.extracted_at`,
      )
      .run(
        input.sha256,
        input.language,
        input.sizeBytes,
        input.symbolsJson,
        input.importsJson,
        input.syntaxErrorCount,
        input.extractedAt,
      );
  }
}
