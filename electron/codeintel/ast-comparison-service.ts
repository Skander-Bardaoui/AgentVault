import type { ExtractedFile, ExtractedSymbol, SymbolChangeDraft } from './types';

function draftFromSymbol(
  symbol: ExtractedSymbol,
  changeType: 'added' | 'deleted',
): SymbolChangeDraft {
  return {
    stableIdentifier: symbol.stableIdentifier,
    symbolName: symbol.name,
    symbolType: symbol.kind,
    parentSymbol: symbol.parentSymbol,
    parentStableIdentifier: symbol.parentStableIdentifier,
    changeType,
    oldSignature: changeType === 'deleted' ? symbol.signature : null,
    newSignature: changeType === 'added' ? symbol.signature : null,
    oldCode: changeType === 'deleted' ? symbol.source : null,
    newCode: changeType === 'added' ? symbol.source : null,
    oldStartLine: changeType === 'deleted' ? symbol.startLine : null,
    oldEndLine: changeType === 'deleted' ? symbol.endLine : null,
    newStartLine: changeType === 'added' ? symbol.startLine : null,
    newEndLine: changeType === 'added' ? symbol.endLine : null,
    signatureChanged: false,
    bodyChanged: false,
  };
}

function modifiedDraft(before: ExtractedSymbol, after: ExtractedSymbol): SymbolChangeDraft {
  return {
    stableIdentifier: after.stableIdentifier,
    symbolName: after.name,
    symbolType: after.kind,
    parentSymbol: after.parentSymbol,
    parentStableIdentifier: after.parentStableIdentifier,
    changeType: 'modified',
    oldSignature: before.signature,
    newSignature: after.signature,
    oldCode: before.source,
    newCode: after.source,
    oldStartLine: before.startLine,
    oldEndLine: before.endLine,
    newStartLine: after.startLine,
    newEndLine: after.endLine,
    signatureChanged: before.normalizedSignature !== after.normalizedSignature,
    bodyChanged: before.normalizedBody !== after.normalizedBody,
  };
}

function sortKey(change: SymbolChangeDraft): number {
  return change.newStartLine ?? change.oldStartLine ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Matches symbols by stable identifier. A symbol whose normalized token stream
 * is identical is ignored, so whitespace-only and comment-only edits never
 * produce a modification.
 */
export function compareExtractions(
  before: ExtractedFile,
  after: ExtractedFile,
): { changes: SymbolChangeDraft[]; importsAdded: string[]; importsRemoved: string[] } {
  const beforeById = new Map(before.symbols.map((symbol) => [symbol.stableIdentifier, symbol]));
  const afterById = new Map(after.symbols.map((symbol) => [symbol.stableIdentifier, symbol]));
  const changes: SymbolChangeDraft[] = [];

  for (const symbol of after.symbols) {
    const previous = beforeById.get(symbol.stableIdentifier);
    if (!previous) {
      changes.push(draftFromSymbol(symbol, 'added'));
      continue;
    }
    if (
      previous.normalizedSignature === symbol.normalizedSignature &&
      previous.normalizedBody === symbol.normalizedBody
    ) {
      continue;
    }
    changes.push(modifiedDraft(previous, symbol));
  }

  for (const symbol of before.symbols) {
    if (!afterById.has(symbol.stableIdentifier)) {
      changes.push(draftFromSymbol(symbol, 'deleted'));
    }
  }

  changes.sort((left, right) => {
    const byLine = sortKey(left) - sortKey(right);
    if (byLine !== 0) return byLine;
    return left.symbolName.localeCompare(right.symbolName);
  });

  const beforeImports = new Set(before.imports);
  const afterImports = new Set(after.imports);
  return {
    changes,
    importsAdded: after.imports.filter((entry) => !beforeImports.has(entry)),
    importsRemoved: before.imports.filter((entry) => !afterImports.has(entry)),
  };
}

export class ASTComparisonService {
  compare(before: ExtractedFile, after: ExtractedFile) {
    return compareExtractions(before, after);
  }
}

/** Named symbol-diff facade used by the analysis engine. */
export class SymbolDiffService {
  private readonly comparisons = new ASTComparisonService();

  diff(before: ExtractedFile, after: ExtractedFile) {
    return this.comparisons.compare(before, after);
  }
}
