import type { FileAnalysisDto } from '../channels';
import type { DatabaseService } from '../db/database';
import type {
  InheritedSymbolAttribution,
  NewCodeSymbolChange,
  NewFileAnalysis,
  PersistedFileChange,
} from '../db/models';

/** Durable write path for Phase 7 analyses and their inherited attribution. */
export class CodeChangePersistenceService {
  constructor(private readonly db: DatabaseService) {}

  persist(
    change: PersistedFileChange,
    analysis: NewFileAnalysis,
    symbols: NewCodeSymbolChange[],
  ): FileAnalysisDto {
    return this.db.codeIntelligence.persist(change, analysis, symbols);
  }

  updateAttribution(
    fileChangeId: string,
    attribution: InheritedSymbolAttribution,
  ): void {
    this.db.codeIntelligence.updateAttribution(fileChangeId, attribution);
  }
}
