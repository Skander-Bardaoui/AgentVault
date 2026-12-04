import type { CodeLanguage, CodeSymbolKind } from '../channels';

export type RuleKind = CodeSymbolKind | 'auto';

export interface SymbolRule {
  kind: RuleKind;
  nameField?: string;
  bodyField?: string;
  bodyTypes?: string[];
  /** Symbol can contain other symbols (class, interface, function, method, ...). */
  container?: boolean;
  /** Only treat a variable/field declaration as a function when its value matches. */
  variableFunction?: boolean;
  /** Go type_spec: class vs interface vs type is decided by the declared type node. */
  goTypeSpec?: boolean;
  /** Rust impl_item: the symbol name comes from the `type` field. */
  nameFromType?: boolean;
  /** Selector for names that are not in a simple `name` field. */
  nameFromChildType?: string;
}

export interface LanguageSpec {
  language: CodeLanguage;
  label: string;
  extensions: string[];
  wasmFile: string;
  rules: Record<string, SymbolRule>;
  importTypes: string[];
}

const FUNCTION_VALUE_TYPES = new Set([
  'arrow_function',
  'function_expression',
  'generator_function',
]);

export const LANGUAGE_SPECS: Record<CodeLanguage, LanguageSpec> = {
  javascript: {
    language: 'javascript',
    label: 'JavaScript',
    extensions: ['.js', '.mjs', '.cjs', '.jsx'],
    wasmFile: 'tree-sitter-javascript.wasm',
    rules: {
      function_declaration: { kind: 'function', container: true },
      generator_function_declaration: { kind: 'function', container: true },
      class_declaration: { kind: 'class', container: true },
      method_definition: { kind: 'method', container: true },
      variable_declarator: { kind: 'function', container: true, variableFunction: true },
      field_definition: { kind: 'method', container: true, variableFunction: true },
    },
    importTypes: ['import_statement'],
  },
  typescript: {
    language: 'typescript',
    label: 'TypeScript',
    extensions: ['.ts', '.mts', '.cts'],
    wasmFile: 'tree-sitter-typescript.wasm',
    rules: {
      function_declaration: { kind: 'function', container: true },
      generator_function_declaration: { kind: 'function', container: true },
      function_signature: { kind: 'function', container: true },
      class_declaration: { kind: 'class', container: true },
      abstract_class_declaration: { kind: 'class', container: true },
      interface_declaration: { kind: 'interface', container: true },
      type_alias_declaration: { kind: 'type', container: true, bodyField: 'none' },
      enum_declaration: { kind: 'enum', container: true },
      method_definition: { kind: 'method', container: true },
      method_signature: { kind: 'method', container: true, bodyField: 'none' },
      abstract_method_signature: { kind: 'method', container: true, bodyField: 'none' },
      variable_declarator: { kind: 'function', container: true, variableFunction: true },
      public_field_definition: { kind: 'method', container: true, variableFunction: true },
      field_definition: { kind: 'method', container: true, variableFunction: true },
    },
    importTypes: ['import_statement'],
  },
  tsx: {
    language: 'tsx',
    label: 'TSX',
    extensions: ['.tsx'],
    wasmFile: 'tree-sitter-tsx.wasm',
    rules: {
      function_declaration: { kind: 'function', container: true },
      generator_function_declaration: { kind: 'function', container: true },
      function_signature: { kind: 'function', container: true },
      class_declaration: { kind: 'class', container: true },
      abstract_class_declaration: { kind: 'class', container: true },
      interface_declaration: { kind: 'interface', container: true },
      type_alias_declaration: { kind: 'type', container: true, bodyField: 'none' },
      enum_declaration: { kind: 'enum', container: true },
      method_definition: { kind: 'method', container: true },
      method_signature: { kind: 'method', container: true, bodyField: 'none' },
      abstract_method_signature: { kind: 'method', container: true, bodyField: 'none' },
      variable_declarator: { kind: 'function', container: true, variableFunction: true },
      public_field_definition: { kind: 'method', container: true, variableFunction: true },
      field_definition: { kind: 'method', container: true, variableFunction: true },
    },
    importTypes: ['import_statement'],
  },
  python: {
    language: 'python',
    label: 'Python',
    extensions: ['.py', '.pyi'],
    wasmFile: 'tree-sitter-python.wasm',
    rules: {
      function_definition: { kind: 'auto', container: true },
      class_definition: { kind: 'class', container: true },
    },
    importTypes: ['import_statement', 'import_from_statement'],
  },
  php: {
    language: 'php',
    label: 'PHP',
    extensions: ['.php'],
    wasmFile: 'tree-sitter-php.wasm',
    rules: {
      function_definition: { kind: 'function', container: true },
      method_declaration: { kind: 'method', container: true },
      class_declaration: { kind: 'class', container: true },
      interface_declaration: { kind: 'interface', container: true },
      trait_declaration: { kind: 'class', container: true },
      enum_declaration: { kind: 'enum', container: true },
    },
    importTypes: ['namespace_use_declaration'],
  },
  java: {
    language: 'java',
    label: 'Java',
    extensions: ['.java'],
    wasmFile: 'tree-sitter-java.wasm',
    rules: {
      method_declaration: { kind: 'method', container: true },
      constructor_declaration: { kind: 'constructor', container: true },
      compact_constructor_declaration: { kind: 'constructor', container: true },
      class_declaration: { kind: 'class', container: true },
      interface_declaration: { kind: 'interface', container: true },
      enum_declaration: { kind: 'enum', container: true },
      record_declaration: { kind: 'class', container: true },
      annotation_type_declaration: { kind: 'interface', container: true },
    },
    importTypes: ['import_declaration'],
  },
  csharp: {
    language: 'csharp',
    label: 'C#',
    extensions: ['.cs'],
    wasmFile: 'tree-sitter-c_sharp.wasm',
    rules: {
      method_declaration: { kind: 'method', container: true },
      constructor_declaration: { kind: 'constructor', container: true },
      local_function_statement: { kind: 'function', container: true },
      class_declaration: { kind: 'class', container: true },
      interface_declaration: { kind: 'interface', container: true },
      struct_declaration: { kind: 'class', container: true },
      record_declaration: { kind: 'class', container: true },
      enum_declaration: { kind: 'enum', container: true },
    },
    importTypes: ['using_directive'],
  },
  go: {
    language: 'go',
    label: 'Go',
    extensions: ['.go'],
    wasmFile: 'tree-sitter-go.wasm',
    rules: {
      function_declaration: { kind: 'function', container: true },
      method_declaration: { kind: 'method', container: true },
      type_spec: { kind: 'auto', container: true, goTypeSpec: true },
      method_elem: { kind: 'method', bodyField: 'none' },
    },
    importTypes: ['import_spec'],
  },
  rust: {
    language: 'rust',
    label: 'Rust',
    extensions: ['.rs'],
    wasmFile: 'tree-sitter-rust.wasm',
    rules: {
      function_item: { kind: 'auto', container: true },
      function_signature_item: { kind: 'auto', bodyField: 'none' },
      struct_item: { kind: 'class', container: true },
      enum_item: { kind: 'enum', container: true },
      trait_item: { kind: 'interface', container: true },
      impl_item: { kind: 'class', bodyTypes: ['declaration_list'], nameFromType: true, container: true },
      type_item: { kind: 'type', container: true, bodyField: 'none' },
    },
    importTypes: ['use_declaration', 'extern_crate_declaration'],
  },
};

export class LanguageDetectionService {
  static readonly supportedLanguages = Object.keys(LANGUAGE_SPECS) as CodeLanguage[];

  static detect(filePath: string): CodeLanguage | null {
    const lower = filePath.toLowerCase();
    for (const spec of Object.values(LANGUAGE_SPECS)) {
      if (spec.extensions.some((extension) => lower.endsWith(extension))) {
        return spec.language;
      }
    }
    return null;
  }

  static spec(language: CodeLanguage): LanguageSpec {
    return LANGUAGE_SPECS[language];
  }

  static isFunctionValueType(nodeType: string): boolean {
    return FUNCTION_VALUE_TYPES.has(nodeType);
  }

  static label(language: CodeLanguage): string {
    return LANGUAGE_SPECS[language].label;
  }
}

export const COMMENT_NODE_TYPES = new Set([
  'comment',
  'line_comment',
  'block_comment',
  'documentation_comment',
  'doc_comment',
]);
