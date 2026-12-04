import path from 'node:path';
import type { AgentCapabilityService } from '../../capability-service';
import {
  commandLineHas,
  executableName,
  isElectronHelper,
  pathHasSegment,
} from '../../process-utils';
import { BaseAgentAdapter } from '../../base-adapter';
import { agentDefinition } from '../../definitions';
import type { AgentEnvironment, IdentificationMatch, ProcessSnapshot } from '../../types';

const definition = agentDefinition(
  {
    agentKey: 'opencode',
    name: 'OpenCode',
    type: 'cli',
    description: 'OpenCode CLI and desktop processes.',
    vendor: 'OpenCode',
    capabilityOverrides: {
      session_detection: 'supported',
      prompt_capture: 'supported',
      response_capture: 'supported',
      tool_execution_events: 'partial',
    },
    capabilityDetails: {
      session_detection:
        'Documented OpenCode plugin events are spooled locally after the AgentVault capture plugin is installed.',
      prompt_capture:
        'User prompts are captured through the documented OpenCode plugin event stream; the plugin must be installed explicitly.',
      response_capture:
        'Assistant messages are captured through the documented OpenCode plugin event stream; the plugin must be installed explicitly.',
      tool_execution_events:
        'Tool start/completion names are captured through the plugin; tool inputs and outputs are deliberately not spooled.',
    },
  },
  'supported',
  'OpenCode CLI and desktop processes are detected without reading their content.',
);

const NODE_NAMES = new Set(['node.exe', 'bun.exe', 'deno.exe']);

export class OpenCodeAdapter extends BaseAgentAdapter {
  constructor(capabilities: AgentCapabilityService) {
    super({ definition, capabilities });
  }

  protected matches(process: ProcessSnapshot): IdentificationMatch | null {
    const name = executableName(process);
    const executablePath = process.executablePath;

    if (name === 'opencode.exe') {
      if (isElectronHelper(process.commandLine)) return null;
      const methods = ['executable-name:opencode.exe'];
      if (pathHasSegment(executablePath, '@opencode-aidesktop')) {
        methods.push('install-path:@opencode-aidesktop');
      }
      return { methods, confidence: 0.99, executablePath };
    }

    if (NODE_NAMES.has(name)) {
      const matchedToken = ['opencode-ai', '@opencode-ai\\opencode', '\\opencode\\bin\\opencode'].find(
        (token) => commandLineHas(process.commandLine, token),
      );
      if (!matchedToken) return null;
      return {
        methods: [`command-line:${matchedToken}`],
        confidence: 0.82,
        executablePath,
      };
    }

    return null;
  }

  protected installationCandidates(environment: AgentEnvironment): string[] {
    return [
      path.join(
        environment.localAppData,
        'Programs',
        '@opencode-aidesktop',
        'OpenCode.exe',
      ),
      path.join(environment.appData, 'npm', 'opencode.cmd'),
      path.join(environment.homeDir, '.bun', 'bin', 'opencode.exe'),
    ];
  }

  protected configurationDirectories(environment: AgentEnvironment): string[] {
    return [path.join(environment.homeDir, '.config', 'opencode')];
  }
}
