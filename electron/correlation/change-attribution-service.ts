import type {
  AttributionEvidenceSource,
  CorrelationConfidence,
  FileAttributionAction,
  FileAttributionDto,
  FileChangeContextDto,
  FileChangeDetailsDto,
  FileSnapshotDto,
  GitEvidenceDto,
  SnapshotContentDto,
} from '../channels';
import type { DatabaseService } from '../db/database';
import { NotFoundError, ValidationError } from '../db/errors';
import type { PersistedFileChange } from '../db/models';
import { nowIso } from '../db/time';
import type { FileSnapshotService } from './file-snapshot-service';
import type { GitDiffService } from './git-diff-service';
import { unifiedLineDiff } from './text-diff';
import { confidenceRank, type AttributionDecision } from './types';

interface ContextRow {
  session_id: string;
  session_title: string;
  prompt_id: string | null;
  prompt_sequence_number: number | null;
  prompt_text: string | null;
  agent_name: string | null;
}

interface AttributionInput {
  promptId: string | null;
  sessionId: string | null;
  confidence: CorrelationConfidence;
  evidenceSources: AttributionEvidenceSource[];
  associationMethod: string;
  isManual: boolean;
}

/**
 * Writes formal attributions and supports manual correction. Automatic results
 * never overwrite a manual decision; manual changes are always persisted as
 * attribution rows so the file change, prompt and session history survive.
 */
export class ChangeAttributionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly snapshots: FileSnapshotService,
    private readonly git: GitDiffService | null,
  ) {}

  persistDecision(change: PersistedFileChange, decision: AttributionDecision): FileAttributionDto {
    const existing = this.db.fileAttributions.getByFileChange(change.id);
    if (existing?.isManual) {
      return existing;
    }
    if (
      existing &&
      existing.confidence === decision.confidence &&
      existing.promptId === decision.promptId &&
      existing.associationMethod === decision.associationMethod
    ) {
      return existing;
    }
    if (
      existing &&
      confidenceRank(decision.confidence) < confidenceRank(existing.confidence)
    ) {
      return existing;
    }

    const attribution = this.db.fileAttributions.upsert({
      fileChangeId: change.id,
      promptId: decision.promptId,
      sessionId: decision.sessionId,
      confidence: decision.confidence,
      evidenceSources: decision.evidenceSources,
      associationMethod: decision.associationMethod,
      correlationTimestamp: nowIso(),
      isManual: false,
    });

    if (decision.confidence === 'high' && decision.promptId) {
      this.db.fileChanges.setAssociation(
        change.id,
        decision.sessionId ?? change.sessionId,
        decision.promptId,
        'agent',
      );
    } else if (decision.confidence === 'medium' && decision.promptId) {
      this.db.fileChanges.setAssociation(
        change.id,
        decision.sessionId ?? change.sessionId,
        decision.promptId,
      );
    }
    return attribution;
  }

  applyManual(
    fileChangeId: string,
    action: FileAttributionAction,
    promptId: string | null = null,
  ): FileChangeDetailsDto {
    const change = this.db.fileChanges.getById(fileChangeId);
    if (!change) {
      throw new NotFoundError('File change not found.');
    }

    switch (action) {
      case 'assign': {
        if (!promptId) {
          throw new ValidationError('A prompt must be selected to assign attribution.');
        }
        const prompt = this.db.prompts.getById(promptId);
        if (!prompt) {
          throw new NotFoundError('Prompt not found.');
        }
        this.writeManual(change.id, {
          promptId: prompt.id,
          sessionId: prompt.sessionId,
          confidence: 'high',
          evidenceSources: ['manual'],
          associationMethod: 'manual_assignment',
          isManual: true,
        });
        this.db.fileChanges.setAssociation(change.id, prompt.sessionId, prompt.id, 'agent');
        break;
      }
      case 'remove': {
        this.writeManual(change.id, {
          promptId: null,
          sessionId: null,
          confidence: 'unattributed',
          evidenceSources: ['manual'],
          associationMethod: 'manual_removed',
          isManual: true,
        });
        this.db.fileChanges.setAssociation(change.id, null, null);
        break;
      }
      case 'mark_unknown': {
        this.writeManual(change.id, {
          promptId: null,
          sessionId: null,
          confidence: 'unattributed',
          evidenceSources: ['manual'],
          associationMethod: 'manual_marked_unknown',
          isManual: true,
        });
        this.db.fileChanges.setAssociation(change.id, null, null);
        break;
      }
      case 'mark_manual': {
        const existing = this.db.fileAttributions.getByFileChange(change.id);
        if (promptId) {
          const prompt = this.db.prompts.getById(promptId);
          if (!prompt) {
            throw new NotFoundError('Prompt not found.');
          }
          this.writeManual(change.id, {
            promptId: prompt.id,
            sessionId: prompt.sessionId,
            confidence: 'high',
            evidenceSources: this.mergeManual(existing?.evidenceSources),
            associationMethod: 'manual_assignment',
            isManual: true,
          });
          this.db.fileChanges.setAssociation(change.id, prompt.sessionId, prompt.id, 'agent');
        } else if (existing) {
          this.writeManual(change.id, {
            promptId: existing.promptId,
            sessionId: existing.sessionId,
            confidence: existing.confidence,
            evidenceSources: this.mergeManual(existing.evidenceSources),
            associationMethod: `${existing.associationMethod}+manual`,
            isManual: true,
          });
        } else {
          throw new ValidationError('This file change has no attribution to mark as manual.');
        }
        break;
      }
      default:
        throw new ValidationError('Unsupported attribution action.');
    }

    return this.getDetails(fileChangeId);
  }

  getDetails(fileChangeId: string): FileChangeDetailsDto {
    const change = this.db.fileChanges.getById(fileChangeId);
    if (!change) {
      throw new NotFoundError('File change not found.');
    }

    const attribution = this.db.fileAttributions.getByFileChange(change.id);
    const promptId = attribution?.promptId ?? change.promptId;
    const sessionId = attribution?.sessionId ?? change.sessionId;
    const context = promptId || sessionId ? this.loadContext(promptId, sessionId) : null;
    const snapshots = this.db.fileSnapshots.listByFileChange(change.id);
    const beforeSnapshot = snapshots.find((entry) => entry.phase === 'before') ?? null;
    const afterSnapshot = snapshots.find((entry) => entry.phase === 'after') ?? null;
    const before = beforeSnapshot ? this.snapshots.readSnapshotText(beforeSnapshot) : null;
    const after = afterSnapshot ? this.snapshots.readSnapshotText(afterSnapshot) : null;
    const git = this.git ? this.git.evidence(change.filePath) : null;
    const analysis = this.db.codeIntelligence.getByFileChange(change.id);

    return {
      change,
      attribution,
      context,
      snapshots,
      before,
      after,
      diff: this.buildDiff(before, after, git),
      git,
      analysis,
    };
  }

  private writeManual(fileChangeId: string, input: AttributionInput): void {
    this.db.fileAttributions.upsert({
      fileChangeId,
      promptId: input.promptId,
      sessionId: input.sessionId,
      confidence: input.confidence,
      evidenceSources: input.evidenceSources,
      associationMethod: input.associationMethod,
      correlationTimestamp: nowIso(),
      isManual: input.isManual,
    });
  }

  private mergeManual(
    existing: AttributionEvidenceSource[] | undefined,
  ): AttributionEvidenceSource[] {
    const sources = new Set<AttributionEvidenceSource>(existing ?? []);
    sources.add('manual');
    return [...sources];
  }

  private loadContext(promptId: string | null, sessionId: string | null): FileChangeContextDto | null {
    if (!sessionId) return null;
    const row = this.db.connection
      .prepare<[string | null, string], ContextRow>(
        `SELECT s.id AS session_id, s.title AS session_title,
                pr.id AS prompt_id, pr.sequence_number AS prompt_sequence_number,
                pr.prompt_text, a.name AS agent_name
         FROM sessions s
         LEFT JOIN prompts pr ON pr.id = ?
         LEFT JOIN agents a ON a.id = s.agent_id
         WHERE s.id = ?`,
      )
      .get(promptId, sessionId);
    if (!row) return null;
    return {
      sessionId: row.session_id,
      sessionTitle: row.session_title,
      promptId: row.prompt_id,
      promptSequenceNumber: row.prompt_sequence_number,
      promptText: row.prompt_text,
      agentName: row.agent_name,
    };
  }

  private buildDiff(
    before: SnapshotContentDto | null,
    after: SnapshotContentDto | null,
    git: GitEvidenceDto | null,
  ): string | null {
    if (before || after) {
      const diff = unifiedLineDiff(before?.text ?? null, after?.text ?? null);
      if (diff.length > 0) return diff;
    }
    return git?.diff ?? null;
  }

  listSnapshots(fileChangeId: string): FileSnapshotDto[] {
    return this.db.fileSnapshots.listByFileChange(fileChangeId);
  }
}
