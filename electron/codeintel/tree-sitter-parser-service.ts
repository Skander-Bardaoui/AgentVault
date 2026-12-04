import fs from 'node:fs';
import path from 'node:path';
import { Language, Parser, type Node as SyntaxNode, type Tree } from 'web-tree-sitter';
import type { CodeLanguage } from '../channels';
import { LANGUAGE_SPECS } from './languages';

function unpackedIfNeeded(filePath: string): string {
  const unpacked = filePath.replace(
    `${path.sep}app.asar${path.sep}`,
    `${path.sep}app.asar.unpacked${path.sep}`,
  );
  return unpacked !== filePath && fs.existsSync(unpacked) ? unpacked : filePath;
}

function wasmDirectory(): string {
  return unpackedIfNeeded(
    path.join(path.dirname(require.resolve('tree-sitter-wasms/package.json')), 'out'),
  );
}

function coreWasmPath(): string {
  return unpackedIfNeeded(
    path.join(path.dirname(require.resolve('web-tree-sitter')), 'tree-sitter.wasm'),
  );
}

/**
 * Lazily boots the Tree-sitter WASM runtime and loads one grammar per language.
 * Parsing is serialized because Tree-sitter parsers are stateful.
 */
export class TreeSitterParserService {
  private initPromise: Promise<void> | null = null;
  private readonly languages = new Map<CodeLanguage, Language>();
  private readonly parsers = new Map<CodeLanguage, Parser>();
  private parseChain: Promise<unknown> = Promise.resolve();
  private disposed = false;

  async initialize(): Promise<void> {
    if (this.disposed) {
      throw new Error('The Tree-sitter parser service has been disposed.');
    }
    this.initPromise ??= this.boot();
    await this.initPromise;
  }

  async parse(language: CodeLanguage, text: string): Promise<Tree> {
    return this.exclusive(async () => {
      await this.initialize();
      const parser = await this.parserFor(language);
      const tree = parser.parse(text);
      if (!tree) {
        throw new Error(`Tree-sitter could not parse ${LANGUAGE_SPECS[language].label}.`);
      }
      return tree;
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const parser of this.parsers.values()) {
      parser.delete();
    }
    this.parsers.clear();
    this.languages.clear();
  }

  private async boot(): Promise<void> {
    const corePath = coreWasmPath();
    if (!fs.existsSync(corePath)) {
      throw new Error(`Tree-sitter runtime WASM was not found at ${corePath}.`);
    }
    await Parser.init({
      locateFile: () => corePath,
    } as Parameters<typeof Parser.init>[0]);
  }

  private async parserFor(language: CodeLanguage): Promise<Parser> {
    const existing = this.parsers.get(language);
    if (existing) return existing;
    let grammar = this.languages.get(language);
    if (!grammar) {
      const spec = LANGUAGE_SPECS[language];
      const grammarPath = path.join(wasmDirectory(), spec.wasmFile);
      if (!fs.existsSync(grammarPath)) {
        throw new Error(`Tree-sitter grammar was not found: ${grammarPath}`);
      }
      grammar = await Language.load(grammarPath);
      this.languages.set(language, grammar);
    }
    const parser = new Parser();
    parser.setLanguage(grammar);
    this.parsers.set(language, parser);
    return parser;
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.parseChain.then(work, work);
    this.parseChain = next.catch(() => undefined);
    return next;
  }
}

export function countSyntaxErrors(root: SyntaxNode): number {
  if (!root.hasError) return 0;
  let count = 0;
  const visit = (node: SyntaxNode): void => {
    if (node.isError || node.isMissing) count += 1;
    for (const child of node.children) {
      if (child) visit(child);
    }
  };
  visit(root);
  return count;
}
