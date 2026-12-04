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
    agentKey: 'cursor',
    name: 'Cursor',
    type: 'ide',
    description: 'Cursor IDE main processes and the cursor-agent CLI.',
    vendor: 'Anysphere',
  },
  'supported',
  'Cursor main processes and cursor-agent processes are detected; Electron helper processes are ignored.',
);

export class CursorAdapter extends BaseAgentAdapter {
  constructor(capabilities: AgentCapabilityService) {
    super({ definition, capabilities });
  }

  protected matches(process: ProcessSnapshot): IdentificationMatch | null {
    const name = executableName(process);
    const executablePath = process.executablePath;

    if (name === 'cursor.exe') {
      if (isElectronHelper(process.commandLine)) return null;
      if (!pathHasSegment(executablePath, 'cursor')) return null;
      return {
        methods: ['executable-name:cursor.exe', 'install-path:cursor'],
        confidence: 0.97,
        executablePath,
      };
    }

    if (name === 'cursor-agent.exe') {
      return {
        methods: ['executable-name:cursor-agent.exe'],
        confidence: 0.99,
        executablePath,
      };
    }

    if ((name === 'node.exe' || name === 'bun.exe') && commandLineHas(process.commandLine, 'cursor-agent')) {
      return {
        methods: ['command-line:cursor-agent'],
        confidence: 0.82,
        executablePath,
      };
    }

    return null;
  }

  protected installationCandidates(environment: AgentEnvironment): string[] {
    return [
      path.join(environment.localAppData, 'Programs', 'cursor', 'Cursor.exe'),
      path.join(environment.programFiles, 'Cursor', 'Cursor.exe'),
      path.join(environment.homeDir, '.local', 'bin', 'cursor-agent.exe'),
      path.join(environment.appData, 'npm', 'cursor-agent.cmd'),
    ];
  }

  protected configurationDirectories(environment: AgentEnvironment): string[] {
    return [path.join(environment.homeDir, '.cursor')];
  }
}
