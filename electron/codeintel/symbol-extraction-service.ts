import type { CodeLanguage, CodeSymbolKind } from '../channels';
import { COMMENT_NODE_TYPES, LANGUAGE_SPECS, LanguageDetectionService, type SymbolRule } from './languages';
import type { ExtractedFile, ExtractedSymbol } from './types';
import { countSyntaxErrors, TreeSitterParserService } from './tree-sitter-parser-service';
import type { Node as SyntaxNode } from 'web-tree-sitter';

const DEFAULT_MAX_SYMBOLS = 5000;
const MAX_SIGNATURE_CHARS = 4000;
const MAX_SOURCE_CHARS = 50_000;
const IDENTIFIER_TYPES = new Set([
  'identifier',
  'type_identifier',
  'field_identifier',
  'property_identifier',
  'constant',
  'name',
  'namespace_identifier',
]);

const FALLBACK_BODY_TYPES = new Set([
  'statement_block',
  'block',
  'class_body',
  'declaration_list',
  'interface_body',
  'enum_body',
  'enum_body_declarations',
  'compound_statement',
  'field_declaration_list',
  'enum_variant_list',
  'class_body_declaration',
]);

interface PendingSymbol {
  node: SyntaxNode;
  bodyNode: SyntaxNode | null;
  symbol: Omit<ExtractedSymbol, 'normalizedSignature' | 'normalizedBody'>;
}

function directChildOfType(node: SyntaxNode, types: string[]): SyntaxNode | null {
  if (types.length === 0) return null;
  for (const child of node.children) {
    if (child && types.includes(child.type)) return child;
  }
  return null;
}

function firstIdentifier(node: SyntaxNode): SyntaxNode | null {
  for (const child of node.namedChildren) {
    if (child && IDENTIFIER_TYPES.has(child.type)) return child;
  }
  return null;
}

function resolveName(node: SyntaxNode, rule: SymbolRule): string | null {
  if (rule.nameFromType) {
    const typeNode = node.childForFieldName('type');
    return typeNode ? typeNode.text.trim() : null;
  }
  const nameNode =
    node.childForFieldName(rule.nameField ?? 'name') ??
    firstIdentifier(node) ??
    (rule.nameFromChildType
      ? directChildOfType(node, [rule.nameFromChildType])
      : null);
  if (!nameNode) return null;
  const text = nameNode.text.trim();
  return text.length > 0 && text.length <= 500 ? text : null;
}

function resolveKind(
  node: SyntaxNode,
  rule: SymbolRule,
  parentKind: CodeSymbolKind | null,
): CodeSymbolKind {
  if (rule.kind !== 'auto') return rule.kind;
  if (rule.goTypeSpec) {
    const typeNode = node.childForFieldName('type');
    if (typeNode?.type === 'struct_type') return 'class';
    if (typeNode?.type === 'interface_type') return 'interface';
    return 'type';
  }
  if (parentKind === 'class' || parentKind === 'interface' || parentKind === 'enum') {
    return 'method';
  }
  return 'function';
}

function resolveBody(
  node: SyntaxNode,
  rule: SymbolRule,
  record: LanguageSpecLookup,
): SyntaxNode | null {
  if (rule.bodyField === 'none') return null;
  if (rule.variableFunction) {
    const value = node.childForFieldName('value');
    if (!value) return null;
    return (
      value.childForFieldName('body') ??
      directChildOfType(value, ['statement_block']) ??
      (value.type === 'arrow_function' ? value.childForFieldName('body') : null)
    );
  }
  if (rule.goTypeSpec) {
    return node.childForFieldName('type');
  }
  const explicit = node.childForFieldName(rule.bodyField ?? 'body');
  if (explicit) return explicit;
  const types = rule.bodyTypes ?? record.fallbackBodyTypes;
  return directChildOfType(node, types);
}

interface LanguageSpecLookup {
  fallbackBodyTypes: string[];
}

function tokenizeRange(
  root: SyntaxNode,
  source: string,
  startIndex: number,
  endIndex: number,
  skipStarts: Set<number>,
): string {
  const tokens: string[] = [];
  const visit = (node: SyntaxNode): void => {
    if (node.endIndex <= startIndex || node.startIndex >= endIndex) return;
    if (skipStarts.has(node.startIndex)) return;
    if (node.childCount === 0) {
      if (node.isExtra || COMMENT_NODE_TYPES.has(node.type)) return;
      const text = source.slice(
        Math.max(node.startIndex, startIndex),
        Math.min(node.endIndex, endIndex),
      );
      tokens.push(`${node.type}\u0001${text}\u0002`);
      return;
    }
    for (const child of node.children) {
      if (child) visit(child);
    }
  };
  visit(root);
  return tokens.join('');
}

function isDescendant(symbolNode: SyntaxNode, candidate: SyntaxNode): boolean {
  return (
    candidate.startIndex >= symbolNode.startIndex &&
    candidate.endIndex <= symbolNode.endIndex &&
    candidate.startIndex !== symbolNode.startIndex
  );
}

/**
 * Walks the syntax tree, records declarations with their parent symbol, and
 * normalizes signatures/bodies into comment- and whitespace-free token streams.
 */
export class SymbolExtractionService {
  constructor(private readonly parser: TreeSitterParserService) {}

  async extract(
    language: CodeLanguage,
    text: string,
    maxSymbols = DEFAULT_MAX_SYMBOLS,
  ): Promise<ExtractedFile> {
    const tree = await this.parser.parse(language, text);
    try {
      return this.extractFromTree(language, text, tree.rootNode, maxSymbols);
    } finally {
      tree.delete();
    }
  }

  extractFromTree(
    language: CodeLanguage,
    source: string,
    root: SyntaxNode,
    maxSymbols = DEFAULT_MAX_SYMBOLS,
  ): ExtractedFile {
    const spec = LANGUAGE_SPECS[language];
    const pending: PendingSymbol[] = [];
    const counters = new Map<string, number>();
    const imports = new Map<string, string>();
    let truncated = false;

    const visit = (node: SyntaxNode, stack: PendingSymbol[]): void => {
      const rule = spec.rules[node.type];
      let current: PendingSymbol | null = null;
      let childStack = stack;

      if (rule) {
        const name = resolveName(node, rule);
        const isFunctionValue =
          !rule.variableFunction ||
          (() => {
            const value = node.childForFieldName('value');
            return Boolean(value && LanguageDetectionService.isFunctionValueType(value.type));
          })();
        const isTypeSpec =
          !rule.goTypeSpec || Boolean(node.childForFieldName('type'));
        if (name && isFunctionValue && isTypeSpec) {
          const parent = stack.length > 0 ? stack[stack.length - 1].symbol : null;
          const kind = resolveKind(node, rule, parent?.kind ?? null);
          const parentStable = parent?.stableIdentifier ?? null;
          const counterKey = `${kind}|${parentStable ?? 'root'}|${name}`;
          const ordinal = (counters.get(counterKey) ?? 0) + 1;
          counters.set(counterKey, ordinal);
          if (pending.length >= maxSymbols) {
            truncated = true;
          } else {
            const bodyNode = resolveBody(node, rule, {
              fallbackBodyTypes: [...FALLBACK_BODY_TYPES],
            });
            const symbol: PendingSymbol = {
              node,
              bodyNode,
              symbol: {
                stableIdentifier: `${language}:${kind}:${parentStable ?? 'root'}:${name}#${ordinal}`,
                name,
                kind,
                parentSymbol: parent?.name ?? null,
                parentStableIdentifier: parentStable,
                startLine: node.startPosition.row + 1,
                endLine: node.endPosition.row + 1,
                startIndex: node.startIndex,
                endIndex: node.endIndex,
                signature: '',
                source: '',
              },
            };
            pending.push(symbol);
            current = symbol;
            if (rule.container) {
              childStack = [...stack, symbol];
            }
          }
        }
      }

      if (spec.importTypes.includes(node.type)) {
        const normalized = tokenizeRange(node, source, node.startIndex, node.endIndex, new Set());
        if (!imports.has(normalized)) {
          imports.set(normalized, source.slice(node.startIndex, node.endIndex).trim().slice(0, 1000));
        }
      }

      for (const child of node.namedChildren) {
        if (child) visit(child, childStack);
      }
    };

    visit(root, []);

    const symbols: ExtractedSymbol[] = pending.map((entry) => {
      const signatureEnd = entry.bodyNode?.startIndex ?? entry.node.endIndex;
      const skip = new Set(
        pending
          .filter((other) => other !== entry && isDescendant(entry.node, other.node))
          .map((other) => other.node.startIndex),
      );
      const normalizedSignature = tokenizeRange(
        entry.node,
        source,
        entry.node.startIndex,
        signatureEnd,
        new Set(),
      );
      const normalizedBody = entry.bodyNode
        ? tokenizeRange(
            entry.bodyNode,
            source,
            entry.bodyNode.startIndex,
            entry.bodyNode.endIndex,
            skip,
          )
        : '';
      return {
        ...entry.symbol,
        signature: source
          .slice(entry.node.startIndex, signatureEnd)
          .trim()
          .slice(0, MAX_SIGNATURE_CHARS),
        source: source
          .slice(entry.node.startIndex, entry.node.endIndex)
          .slice(0, MAX_SOURCE_CHARS),
        normalizedSignature,
        normalizedBody,
      };
    });

    return {
      language,
      symbols,
      imports: [...imports.values()],
      syntaxErrorCount: countSyntaxErrors(root),
      truncated,
    };
  }
}
