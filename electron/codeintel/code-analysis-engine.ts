import { performance } from 'node:perf_hooks';
import { SymbolDiffService } from './ast-comparison-service';
import { SymbolExtractionService } from './symbol-extraction-service';
import { TreeSitterParserService } from './tree-sitter-parser-service';
import type { AnalysisEngineRequest, AnalysisEngineResult } from './types';

export class CodeAnalysisEngine {
  private readonly parser = new TreeSitterParserService();
  private readonly extractor = new SymbolExtractionService(this.parser);
  private readonly differ = new SymbolDiffService();

  async analyze(request: AnalysisEngineRequest): Promise<AnalysisEngineResult> {
    const started = performance.now();
    const maxSymbols = request.maxSymbols;
    const before = await this.extractor.extract(
      request.language,
      request.beforeText,
      maxSymbols,
    );
    const after =
      request.beforeText === request.afterText
        ? before
        : await this.extractor.extract(request.language, request.afterText, maxSymbols);
    const comparison = this.differ.diff(before, after);
    return {
      language: request.language,
      before,
      after,
      changes: comparison.changes,
      importsAdded: comparison.importsAdded,
      importsRemoved: comparison.importsRemoved,
      syntaxErrorCount: Math.max(before.syntaxErrorCount, after.syntaxErrorCount),
      durationMs: Math.max(0, Math.round(performance.now() - started)),
    };
  }

  dispose(): void {
    this.parser.dispose();
  }
}
