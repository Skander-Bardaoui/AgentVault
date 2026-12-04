import type {
  CodeChangeType,
  CodeLanguage,
  CodeSymbolKind,
} from '../channels';

export interface ExtractedSymbol {
  stableIdentifier: string;
  name: string;
  kind: CodeSymbolKind;
  parentSymbol: string | null;
  parentStableIdentifier: string | null;
  startLine: number;
  endLine: number;
  startIndex: number;
  endIndex: number;
  signature: string;
  normalizedSignature: string;
  normalizedBody: string;
  source: string;
}

export interface ExtractedFile {
  language: CodeLanguage;
  symbols: ExtractedSymbol[];
  imports: string[];
  syntaxErrorCount: number;
  truncated: boolean;
}

export interface SymbolChangeDraft {
  stableIdentifier: string;
  symbolName: string;
  symbolType: CodeSymbolKind;
  parentSymbol: string | null;
  parentStableIdentifier: string | null;
  changeType: CodeChangeType;
  oldSignature: string | null;
  newSignature: string | null;
  oldCode: string | null;
  newCode: string | null;
  oldStartLine: number | null;
  oldEndLine: number | null;
  newStartLine: number | null;
  newEndLine: number | null;
  signatureChanged: boolean;
  bodyChanged: boolean;
}

export interface AnalysisEngineRequest {
  language: CodeLanguage;
  filePath: string;
  beforeText: string;
  afterText: string;
  maxSymbols?: number;
}

export interface AnalysisEngineResult {
  language: CodeLanguage;
  before: ExtractedFile;
  after: ExtractedFile;
  changes: SymbolChangeDraft[];
  importsAdded: string[];
  importsRemoved: string[];
  syntaxErrorCount: number;
  durationMs: number;
}
