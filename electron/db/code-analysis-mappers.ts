import type {
  AttributionEvidenceSource,
  CodeAnalysisStatus,
  CodeChangeType,
  CodeLanguage,
  CodeSymbolChangeDto,
  CodeSymbolKind,
  CorrelationConfidence,
  SymbolAttributionSource,
} from '../channels';

export interface FileAnalysisRow {
  id: string;
  file_change_id: string;
  language: string;
  analyzer: string;
  status: string;
  detail: string | null;
  before_sha256: string | null;
  after_sha256: string | null;
  imports_added_json: string;
  imports_removed_json: string;
  syntax_error_count: number;
  symbol_count: number;
  duration_ms: number | null;
  analyzed_at: string;
  attribution_confidence: string;
  attribution_is_manual: number;
  attribution_source: string;
  prompt_id: string | null;
  session_id: string | null;
  agent_id: string | null;
  evidence_json: string;
}

export interface CodeSymbolChangeRow {
  id: string;
  file_analysis_id: string;
  file_change_id: string;
  language: string;
  symbol_name: string;
  symbol_type: string;
  parent_symbol: string | null;
  parent_stable_identifier: string | null;
  stable_identifier: string;
  change_type: string;
  old_signature: string | null;
  new_signature: string | null;
  old_code: string | null;
  new_code: string | null;
  old_start_line: number | null;
  old_end_line: number | null;
  new_start_line: number | null;
  new_end_line: number | null;
  signature_changed: number;
  body_changed: number;
  prompt_id: string | null;
  session_id: string | null;
  agent_id: string | null;
  attribution_confidence: string;
  attribution_is_manual: number;
  attribution_source: string;
  evidence_json: string;
  analyzed_at: string;
  agent_name: string | null;
  session_title: string | null;
  prompt_sequence_number: number | null;
}

export function parseEvidenceSources(raw: string | null): AttributionEvidenceSource[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is AttributionEvidenceSource => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

export function parseStringList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

export function mapSymbolChangeRow(row: CodeSymbolChangeRow): CodeSymbolChangeDto {
  return {
    id: row.id,
    fileAnalysisId: row.file_analysis_id,
    fileChangeId: row.file_change_id,
    language: row.language as CodeLanguage,
    symbolName: row.symbol_name,
    symbolType: row.symbol_type as CodeSymbolKind,
    parentSymbol: row.parent_symbol,
    parentStableIdentifier: row.parent_stable_identifier,
    stableIdentifier: row.stable_identifier,
    changeType: row.change_type as CodeChangeType,
    oldSignature: row.old_signature,
    newSignature: row.new_signature,
    oldCode: row.old_code,
    newCode: row.new_code,
    oldStartLine: row.old_start_line,
    oldEndLine: row.old_end_line,
    newStartLine: row.new_start_line,
    newEndLine: row.new_end_line,
    signatureChanged: row.signature_changed === 1,
    bodyChanged: row.body_changed === 1,
    promptId: row.prompt_id,
    promptSequenceNumber: row.prompt_sequence_number,
    sessionId: row.session_id,
    sessionTitle: row.session_title,
    agentId: row.agent_id,
    agentName: row.agent_name,
    attributionConfidence: row.attribution_confidence as CorrelationConfidence,
    attributionIsManual: row.attribution_is_manual === 1,
    attributionSource: row.attribution_source as SymbolAttributionSource,
    evidenceSources: parseEvidenceSources(row.evidence_json),
    analyzedAt: row.analyzed_at,
  };
}

export function mapAnalysisStatus(value: string): CodeAnalysisStatus {
  return value as CodeAnalysisStatus;
}
