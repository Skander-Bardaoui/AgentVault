import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import type { CodeLanguage } from '../electron/channels';
import { DatabaseService } from '../electron/db/database';
import { FileSnapshotService } from '../electron/correlation/file-snapshot-service';
import { CodeAnalysisEngine } from '../electron/codeintel/code-analysis-engine';
import { CodeAnalysisService } from '../electron/codeintel/code-analysis-service';
import { LanguageDetectionService } from '../electron/codeintel/languages';
import { LANGUAGE_FIXTURES } from './fixtures/codeintel';

const TEST_ROOT = path.join(process.cwd(), '.codeintel-test-data');
const open: DatabaseService[] = [];
const tempDirs: string[] = [];
const services: CodeAnalysisService[] = [];
const engine = new CodeAnalysisEngine();

after(() => engine.dispose());

afterEach(() => {
  while (services.length > 0) services.pop()?.dispose();
  while (open.length > 0) open.pop()?.close();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function tempDir(label: string): string {
  fs.mkdirSync(TEST_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEST_ROOT, `agentvault-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function sha(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function writeFile(dir: string, relative: string, content: string): string {
  const filePath = path.join(dir, relative);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

async function analyze(language: CodeLanguage, before: string, after: string) {
  return engine.analyze({
    language,
    filePath: `fixture.${language}`,
    beforeText: before,
    afterText: after,
    maxSymbols: 5000,
  });
}

describe('Phase 7 Tree-sitter code intelligence', () => {
  it('detects function additions, modifications and deletions with line numbers', async () => {
    const result = await analyze(
      'javascript',
      `function stable() { return 1; }\nfunction removed() { return 2; }\n`,
      `function stable() { return 3; }\nfunction added() { return 4; }\n`,
    );
    const byName = new Map(result.changes.map((entry) => [entry.symbolName, entry]));
    assert.equal(byName.get('added')?.changeType, 'added');
    assert.equal(byName.get('removed')?.changeType, 'deleted');
    assert.equal(byName.get('stable')?.changeType, 'modified');
    assert.equal(byName.get('stable')?.bodyChanged, true);
    assert.equal(byName.get('stable')?.signatureChanged, false);
    assert.ok((byName.get('added')?.newStartLine ?? 0) >= 1);
    assert.ok((byName.get('removed')?.oldStartLine ?? 0) >= 1);
  });

  it('classifies signature-only changes without touching the body', async () => {
    const result = await analyze(
      'typescript',
      `function compute(a: number) { return a; }\n`,
      `function compute(a: number, b: number = 0) { return a; }\n`,
    );
    assert.equal(result.changes.length, 1);
    const change = result.changes[0];
    assert.equal(change.changeType, 'modified');
    assert.equal(change.signatureChanged, true);
    assert.equal(change.bodyChanged, false);
    assert.match(change.oldSignature ?? '', /a: number/);
    assert.match(change.newSignature ?? '', /b: number/);
  });

  it('ignores formatting and comment-only edits', async () => {
    const result = await analyze(
      'javascript',
      `function add(a,b){return a+b;}\n`,
      `function add(a, b) {\n  // reformatted only\n  return a + b;\n}\n`,
    );
    assert.equal(result.changes.length, 0);
  });

  it('attributes nested function changes to the inner symbol only', async () => {
    const result = await analyze(
      'javascript',
      `function outer(x) {\n  function inner(y) { return y + 1; }\n  return inner(x);\n}\n`,
      `function outer(x) {\n  function inner(y) { return y + 2; }\n  return inner(x);\n}\n`,
    );
    assert.equal(result.changes.length, 1);
    const change = result.changes[0];
    assert.equal(change.symbolName, 'inner');
    assert.equal(change.parentSymbol, 'outer');
    assert.equal(change.symbolType, 'function');
  });

  it('shares before extraction when only one side changes', async () => {
    const result = await analyze(
      'typescript',
      `interface User { id: string; }\n`,
      `interface User { id: string; email: string; }\n`,
    );
    assert.equal(result.changes.length, 1);
    assert.equal(result.changes[0].symbolName, 'User');
    assert.equal(result.changes[0].symbolType, 'interface');
    assert.equal(result.changes[0].changeType, 'modified');
  });

  it('reports syntax errors without throwing away recoverable symbols', async () => {
    const result = await analyze(
      'javascript',
      `export function broken( { return 1;\n`,
      `export function okay() { return 1; }\n`,
    );
    assert.ok(result.syntaxErrorCount > 0);
    assert.ok(result.changes.some((entry) => entry.symbolName === 'okay'));
  });

  it('handles multiple changes in one file', async () => {
    const result = await analyze(
      'javascript',
      LANGUAGE_FIXTURES[0].before,
      LANGUAGE_FIXTURES[0].after,
    );
    const added = result.changes.filter((entry) => entry.changeType === 'added');
    const modified = result.changes.filter((entry) => entry.changeType === 'modified');
    const deleted = result.changes.filter((entry) => entry.changeType === 'deleted');
    assert.equal(added.length, 1);
    assert.ok(modified.length >= 2);
    assert.equal(deleted.length, 1);
  });

  it('parses every supported language with real fixtures', async () => {
    for (const fixture of LANGUAGE_FIXTURES) {
      const extension = LanguageDetectionService.spec(fixture.language).extensions[0];
      assert.ok(
        LanguageDetectionService.detect(`fixture${extension}`),
        `missing language spec for ${fixture.language}`,
      );
      const result = await analyze(fixture.language, fixture.before, fixture.after);
      assert.equal(result.language, fixture.language);
      assert.ok(
        result.changes.length > 0,
        `${fixture.language} fixture produced no symbol changes`,
      );
    }
  });

  it('inherits formal attribution and never claims AI for unattributed manual edits', async () => {
    const root = tempDir('db');
    const db = new DatabaseService(path.join(root, 'agentvault.db'));
    open.push(db);
    const snapshotRoot = tempDir('snapshots');
    const analysisService = new CodeAnalysisService(db, {
      snapshotRootDirectory: snapshotRoot,
      useWorker: false,
    });
    services.push(analysisService);
    const snapshots = new FileSnapshotService(db, {
      rootDirectory: snapshotRoot,
      maxBytes: 1024 * 1024,
    });

    const workingDirectory = tempDir('project');
    const agent = db.agents.create({ name: 'Claude Code', type: 'claude-code' });
    const session = db.sessions.create({
      title: 'Session',
      workingDirectory,
      agentId: agent.id,
    });
    const promptRecord = db.prompts.create({
      sessionId: session.id,
      sequenceNumber: 1,
      promptText: 'Refactor the service',
      status: 'completed',
      sentAt: new Date(Date.now() - 30_000).toISOString(),
    });

    const v1 = `export function greet(name) {\n  return \`hello \${name}\`;\n}\n`;
    const v2 = `export function greet(name) {\n  return \`hi \${name}\`;\n}\n\nexport function farewell() {\n  return 'bye';\n}\n`;
    const file = writeFile(workingDirectory, 'service.ts', v1);
    const firstChange = db.fileChanges.insertMany([
      {
        filePath: file,
        operation: 'created',
        oldContentHash: null,
        newContentHash: sha(v1),
        timestamp: new Date(Date.now() - 20_000).toISOString(),
      },
    ])[0];
    snapshots.captureForChange(firstChange);

    const unattributed = await analysisService.analyzeChange(firstChange);
    assert.ok(unattributed);
    let stored = db.codeIntelligence.getByFileChange(firstChange.id);
    assert.ok(stored);
    assert.equal(stored.attributionConfidence, 'unattributed');
    assert.equal(stored.attributionSource, 'none');
    assert.ok(stored.symbols.length >= 1);

    db.fileAttributions.upsert({
      fileChangeId: firstChange.id,
      promptId: promptRecord.id,
      sessionId: session.id,
      confidence: 'high',
      evidenceSources: ['agent_tool_event'],
      associationMethod: 'agent_tool_event_path',
      correlationTimestamp: new Date().toISOString(),
      isManual: false,
    });
    analysisService.refreshAttribution(firstChange.id);
    stored = db.codeIntelligence.getByFileChange(firstChange.id);
    assert.equal(stored?.attributionConfidence, 'high');
    assert.equal(stored?.attributionSource, 'inherited');
    assert.equal(stored?.promptId, promptRecord.id);
    assert.equal(stored?.agentId, agent.id);
    assert.ok(stored?.symbols.every((symbol) => symbol.attributionConfidence === 'high'));

    fs.writeFileSync(file, v2);
    const secondChange = db.fileChanges.insertMany([
      {
        filePath: file,
        operation: 'modified',
        oldContentHash: sha(v1),
        newContentHash: sha(v2),
        timestamp: new Date().toISOString(),
      },
    ])[0];
    db.fileAttributions.upsert({
      fileChangeId: secondChange.id,
      promptId: promptRecord.id,
      sessionId: session.id,
      confidence: 'medium',
      evidenceSources: ['working_directory', 'prompt_timing'],
      associationMethod: 'prompt_context_working_directory',
      correlationTimestamp: new Date().toISOString(),
      isManual: false,
    });
    snapshots.captureForChange(secondChange);

    const analysis = await analysisService.analyzeChange(secondChange);
    assert.equal(analysis?.status, 'analyzed');
    assert.equal(analysis?.attributionConfidence, 'medium');
    assert.equal(analysis?.attributionSource, 'inherited');
    assert.equal(analysis?.agentId, agent.id);
    const inherited = db.codeIntelligence.listSymbolChangesByFileChange(secondChange.id);
    assert.ok(inherited.length >= 2);
    assert.equal(inherited[0].promptSequenceNumber, 1);
    assert.equal(inherited[0].agentName, 'Claude Code');

    const sessionDetails = db.sessions.getDetails(session.id);
    const promptDetail = sessionDetails?.prompts.find(
      (entry) => entry.id === promptRecord.id,
    );
    const fileDetail = promptDetail?.files.find(
      (entry) => entry.fileChangeId === secondChange.id,
    );
    assert.ok(fileDetail);
    assert.ok(fileDetail.symbolChanges.length >= 2);
    assert.equal(fileDetail.symbolChanges[0].attributionConfidence, 'medium');

    const manualPath = writeFile(workingDirectory, 'manual.ts', v1);
    const manualChange = db.fileChanges.insertMany([
      {
        filePath: manualPath,
        operation: 'created',
        changeSource: 'manual',
        oldContentHash: null,
        newContentHash: sha(v1),
        timestamp: new Date().toISOString(),
      },
    ])[0];
    snapshots.captureForChange(manualChange);
    db.fileAttributions.upsert({
      fileChangeId: manualChange.id,
      promptId: promptRecord.id,
      sessionId: session.id,
      confidence: 'high',
      evidenceSources: ['prompt_timing'],
      associationMethod: 'prompt_context_working_directory',
      correlationTimestamp: new Date().toISOString(),
      isManual: false,
    });

    const manualAnalysis = await analysisService.analyzeChange(manualChange);
    assert.equal(manualAnalysis?.attributionConfidence, 'unattributed');
    assert.equal(manualAnalysis?.attributionSource, 'unattributed');
    assert.equal(manualAnalysis?.promptId, null);
    assert.equal(manualAnalysis?.agentId, null);
    assert.ok(
      manualAnalysis?.symbols.every(
        (symbol) => symbol.attributionConfidence === 'unattributed',
      ),
    );
  });
});
