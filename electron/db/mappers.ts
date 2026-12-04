import type {
  AgentDto,
  CaptureCompleteness,
  CaptureSource,
  ChangeSource,
  CorrelationConfidence,
  DetectionStatus,
  FileChangeDto,
  FileOperation,
  IntegrationStatus,
  ProjectDto,
  SessionDto,
  SessionStatus,
} from '../channels';

export const SESSION_SELECT = `
SELECT
  s.id,
  s.title,
  s.status,
  s.working_directory,
  s.project_id,
  p.name AS project_name,
  p.absolute_path AS project_path,
  s.agent_id,
  a.name AS agent_name,
  s.agent_instance_id,
  s.external_session_id,
  s.capture_source,
  s.capture_completeness,
  s.started_at,
  s.ended_at,
  s.last_captured_at,
  (SELECT COUNT(*) FROM prompts pr WHERE pr.session_id = s.id) AS prompt_count,
  (SELECT COUNT(*) FROM prompts pr
    WHERE pr.session_id = s.id AND pr.response_text IS NOT NULL AND length(pr.response_text) > 0
  ) AS response_count,
  COALESCE(
    (SELECT MAX(COALESCE(pr.completed_at, pr.response_started_at, pr.sent_at))
     FROM prompts pr WHERE pr.session_id = s.id),
    s.started_at
  ) AS last_activity_at
FROM sessions s
LEFT JOIN projects p ON p.id = s.project_id
LEFT JOIN agents a ON a.id = s.agent_id
`;

export const FILE_CHANGE_SELECT = `
SELECT
  fc.id,
  fc.session_id,
  COALESCE(fc.prompt_id, fca.prompt_id) AS prompt_id,
  fc.project_id,
  fc.file_path,
  fc.previous_file_path,
  fc.operation,
  fc.change_source,
  fc.old_content_hash,
  fc.new_content_hash,
  fc.timestamp,
  p.name AS project_name,
  p.absolute_path AS project_path,
  a.name AS agent_name,
  fca.confidence AS attribution_confidence,
  fca.is_manual AS attribution_is_manual,
  fca.association_method AS attribution_method,
  fca.evidence_json AS attribution_evidence,
  pr.sequence_number AS prompt_sequence_number,
  (SELECT COUNT(*) FROM file_snapshots fsb
    WHERE fsb.file_change_id = fc.id AND fsb.phase = 'before' AND fsb.status = 'stored') AS has_before_snapshot,
  (SELECT COUNT(*) FROM file_snapshots fsa
    WHERE fsa.file_change_id = fc.id AND fsa.phase = 'after' AND fsa.status = 'stored') AS has_after_snapshot,
  (SELECT COUNT(*) FROM code_changes cc WHERE cc.file_change_id = fc.id AND cc.change_type = 'added') +
    (SELECT COUNT(*) FROM code_symbol_changes cc WHERE cc.file_change_id = fc.id AND cc.change_type = 'added') AS added_count,
  (SELECT COUNT(*) FROM code_changes cc WHERE cc.file_change_id = fc.id AND cc.change_type = 'modified') +
    (SELECT COUNT(*) FROM code_symbol_changes cc WHERE cc.file_change_id = fc.id AND cc.change_type = 'modified') AS modified_count,
  (SELECT COUNT(*) FROM code_changes cc WHERE cc.file_change_id = fc.id AND cc.change_type = 'deleted') +
    (SELECT COUNT(*) FROM code_symbol_changes cc WHERE cc.file_change_id = fc.id AND cc.change_type = 'deleted') AS deleted_count
FROM file_changes fc
LEFT JOIN file_change_attributions fca ON fca.file_change_id = fc.id
LEFT JOIN prompts pr ON pr.id = COALESCE(fc.prompt_id, fca.prompt_id)
LEFT JOIN projects p ON p.id = fc.project_id
LEFT JOIN sessions s ON s.id = fc.session_id
LEFT JOIN agents a ON a.id = s.agent_id
`;

export const PROJECT_SELECT = `
SELECT
  p.id,
  p.name,
  p.absolute_path,
  p.last_activity_at,
  (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id) AS session_count,
  (SELECT COUNT(*) FROM prompts pr JOIN sessions s2 ON s2.id = pr.session_id
    WHERE s2.project_id = p.id) AS prompt_count,
  (SELECT COUNT(*) FROM file_changes fc WHERE fc.project_id = p.id) AS file_change_count
FROM projects p
`;

export const AGENT_SELECT = `
SELECT
  a.id,
  a.name,
  a.type,
  a.executable_path,
  a.detection_status,
  a.integration_status,
  (SELECT COUNT(*) FROM sessions s WHERE s.agent_id = a.id) AS session_count,
  (SELECT COUNT(*) FROM sessions s WHERE s.agent_id = a.id AND s.status = 'active') AS active_session_count,
  MAX(
    COALESCE((SELECT MAX(s.started_at) FROM sessions s WHERE s.agent_id = a.id), ''),
    COALESCE((SELECT MAX(COALESCE(pr.completed_at, pr.sent_at))
      FROM prompts pr JOIN sessions s2 ON s2.id = pr.session_id
      WHERE s2.agent_id = a.id), '')
  ) AS last_activity_at
FROM agents a
`;

export interface SessionRow {
  id: string;
  title: string;
  status: string;
  working_directory: string;
  project_id: string | null;
  project_name: string | null;
  project_path: string | null;
  agent_id: string | null;
  agent_name: string | null;
  agent_instance_id: string | null;
  external_session_id: string | null;
  capture_source: string;
  capture_completeness: string;
  started_at: string;
  ended_at: string | null;
  last_captured_at: string | null;
  prompt_count: number;
  response_count: number;
  last_activity_at: string;
}

export interface ProjectRow {
  id: string;
  name: string;
  absolute_path: string;
  last_activity_at: string | null;
  session_count: number;
  prompt_count: number;
  file_change_count: number;
}

export interface AgentRow {
  id: string;
  name: string;
  type: string;
  executable_path: string | null;
  detection_status: string;
  integration_status: string;
  session_count: number;
  active_session_count: number;
  last_activity_at: string | null;
}

export interface FileChangeRow {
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
  project_name: string | null;
  project_path: string | null;
  agent_name: string | null;
  attribution_confidence: string | null;
  attribution_is_manual: number | null;
  attribution_method: string | null;
  attribution_evidence: string | null;
  prompt_sequence_number: number | null;
  has_before_snapshot: number;
  has_after_snapshot: number;
  added_count: number;
  modified_count: number;
  deleted_count: number;
}

export function mapSessionRow(row: SessionRow): SessionDto {
  return {
    id: row.id,
    title: row.title,
    status: row.status as SessionStatus,
    workingDirectory: row.working_directory,
    projectId: row.project_id,
    projectName: row.project_name,
    projectPath: row.project_path,
    agentId: row.agent_id,
    agentName: row.agent_name,
    agentInstanceId: row.agent_instance_id,
    externalSessionId: row.external_session_id,
    captureSource: row.capture_source as CaptureSource,
    captureCompleteness: row.capture_completeness as CaptureCompleteness,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    promptCount: row.prompt_count,
    responseCount: row.response_count,
    lastActivityAt: row.last_activity_at,
    lastCapturedAt: row.last_captured_at,
  };
}

export function mapProjectRow(row: ProjectRow): ProjectDto {
  return {
    id: row.id,
    name: row.name,
    absolutePath: row.absolute_path,
    sessionCount: row.session_count,
    promptCount: row.prompt_count,
    fileChangeCount: row.file_change_count,
    lastActivityAt: row.last_activity_at,
  };
}

export function mapAgentRow(row: AgentRow): AgentDto {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    executablePath: row.executable_path,
    detectionStatus: row.detection_status as DetectionStatus,
    integrationStatus: row.integration_status as IntegrationStatus,
    sessionCount: row.session_count,
    activeSessionCount: row.active_session_count,
    lastActivityAt: row.last_activity_at || null,
  };
}

export function splitFilePath(filePath: string): { fileName: string; directory: string } {
  const separatorIndex = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  if (separatorIndex < 0) {
    return { fileName: filePath, directory: '' };
  }
  return {
    fileName: filePath.slice(separatorIndex + 1),
    directory: filePath.slice(0, separatorIndex),
  };
}

export function mapFileChangeRow(row: FileChangeRow): FileChangeDto {
  const { fileName, directory } = splitFilePath(row.file_path);
  return {
    id: row.id,
    sessionId: row.session_id,
    promptId: row.prompt_id,
    projectId: row.project_id,
    filePath: row.file_path,
    previousFilePath: row.previous_file_path,
    fileName,
    directory,
    operation: row.operation as FileOperation,
    changeSource: row.change_source as ChangeSource,
    originName: row.agent_name,
    projectName: row.project_name,
    projectPath: row.project_path,
    oldContentHash: row.old_content_hash,
    newContentHash: row.new_content_hash,
    timestamp: row.timestamp,
    codeChangeCounts: {
      added: row.added_count,
      modified: row.modified_count,
      deleted: row.deleted_count,
    },
    attributionConfidence: (row.attribution_confidence as CorrelationConfidence | null) ?? null,
    attributionIsManual: row.attribution_is_manual === 1,
    promptSequenceNumber: row.prompt_sequence_number,
  };
}
