import path from 'node:path';
import type { AgentCapabilityService } from '../../capability-service';
import {
  commandLineHas,
  executableName,
  pathHasSegment,
} from '../../process-utils';
import { BaseAgentAdapter } from '../../base-adapter';
import { agentDefinition } from '../../definitions';
import type { AgentEnvironment, IdentificationMatch, ProcessSnapshot } from '../../types';

const definition = agentDefinition(
  {
    agentKey: 'claude-code',
    name: 'Claude Code',
    type: 'cli',
    description:
      'Anthropic Claude Code CLI processes. The Claude desktop app is deliberately excluded.',
    vendor: 'Anthropic',
    capabilityOverrides: {
      session_detection: 'supported',
      prompt_capture: 'supported',
      response_capture: 'supported',
      tool_execution_events: 'partial',
    },
    capabilityDetails: {
      session_detection:
        'Official Claude Code JSONL transcripts under ~/.claude/projects are tailed incrementally.',
      prompt_capture:
        'Human user turns are read from official Claude Code JSONL transcripts; hook/system entries and sidechains are excluded.',
      response_capture:
        'Assistant text is accumulated from the same official Claude Code session transcripts.',
      tool_execution_events:
        'Tool names and start/completion markers are available, but tool inputs and outputs are not stored.',
    },
  },
  'supported',
  'Claude Code CLI processes are detected by installation path or package command line; the Claude desktop app is never matched.',
);

const NODE_NAMES = new Set(['node.exe', 'bun.exe']);

function hasClaudeCodeTokens(commandLine: string | null): boolean {
  return (
    commandLineHas(commandLine, '@anthropic-ai\\claude-code') ||
    commandLineHas(commandLine, '\\claude-code\\cli.js') ||
    commandLineHas(commandLine, '\\claude-code\\dist\\cli.js')
  );
}

function hasClaudeCodePath(executablePath: string | null): boolean {
  return (
    pathHasSegment(executablePath, '.local') ||
    pathHasSegment(executablePath, '.claude') ||
    pathHasSegment(executablePath, 'claude-code')
  );
}

export class ClaudeCodeAdapter extends BaseAgentAdapter {
  constructor(capabilities: AgentCapabilityService) {
    super({ definition, capabilities });
  }

  protected matches(process: ProcessSnapshot): IdentificationMatch | null {
    const name = executableName(process);
    const executablePath = process.executablePath;

    if (name === 'claude-code.exe') {
      return {
        methods: ['executable-name:claude-code.exe'],
        confidence: 0.99,
        executablePath,
      };
    }

    if (name === 'claude.exe') {
      if (hasClaudeCodePath(executablePath)) {
        return {
          methods: [
            'executable-name:claude.exe',
            pathHasSegment(executablePath, '.local')
              ? 'install-path:.local/bin'
              : 'install-path:.claude',
          ],
          confidence: 0.96,
          executablePath,
        };
      }
      if (hasClaudeCodeTokens(process.commandLine)) {
        return {
          methods: ['executable-name:claude.exe', 'command-line:@anthropic-ai/claude-code'],
          confidence: 0.9,
          executablePath,
        };
      }
      // Anything else named claude.exe (for example the desktop app) is not Claude Code.
      return null;
    }

    if (NODE_NAMES.has(name) && hasClaudeCodeTokens(process.commandLine)) {
      return {
        methods: ['command-line:@anthropic-ai/claude-code'],
        confidence: 0.84,
        executablePath,
      };
    }

    return null;
  }

  protected installationCandidates(environment: AgentEnvironment): string[] {
    return [
      path.join(environment.homeDir, '.local', 'bin', 'claude.exe'),
      path.join(environment.homeDir, '.local', 'bin', 'claude.cmd'),
      path.join(environment.appData, 'npm', 'claude.cmd'),
    ];
  }

  protected configurationDirectories(environment: AgentEnvironment): string[] {
    return [path.join(environment.homeDir, '.claude')];
  }
}
