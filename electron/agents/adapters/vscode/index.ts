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
    agentKey: 'vscode',
    name: 'VS Code',
    type: 'ide',
    description:
      'Microsoft Visual Studio Code main processes. AI extensions inside VS Code are not attributed.',
    vendor: 'Microsoft',
  },
  'partial',
  'The VS Code main process is detected by install path. AI extension activity inside VS Code is not attributed.',
);

function hasVsCodePath(executablePath: string | null, commandLine: string | null): boolean {
  return (
    pathHasSegment(executablePath, 'Microsoft VS Code') ||
    pathHasSegment(executablePath, 'Microsoft VS Code Insiders') ||
    commandLineHas(commandLine, 'Microsoft VS Code')
  );
}

export class VsCodeAdapter extends BaseAgentAdapter {
  constructor(capabilities: AgentCapabilityService) {
    super({ definition, capabilities });
  }

  protected matches(process: ProcessSnapshot): IdentificationMatch | null {
    const name = executableName(process);
    if (name !== 'code.exe' && name !== 'code - insiders.exe') return null;
    if (isElectronHelper(process.commandLine)) return null;
    if (!hasVsCodePath(process.executablePath, process.commandLine)) return null;
    return {
      methods: [
        `executable-name:${name}`,
        pathHasSegment(process.executablePath, 'Microsoft VS Code Insiders')
          ? 'install-path:Microsoft VS Code Insiders'
          : 'install-path:Microsoft VS Code',
      ],
      confidence: 0.95,
      executablePath: process.executablePath,
    };
  }

  protected installationCandidates(environment: AgentEnvironment): string[] {
    return [
      path.join(
        environment.localAppData,
        'Programs',
        'Microsoft VS Code',
        'Code.exe',
      ),
      path.join(environment.programFiles, 'Microsoft VS Code', 'Code.exe'),
      path.join(
        environment.localAppData,
        'Programs',
        'Microsoft VS Code Insiders',
        'Code - Insiders.exe',
      ),
      path.join(environment.programFiles, 'Microsoft VS Code Insiders', 'Code - Insiders.exe'),
    ];
  }

  protected configurationDirectories(environment: AgentEnvironment): string[] {
    return [
      path.join(environment.homeDir, '.vscode'),
      path.join(environment.appData, 'Code'),
    ];
  }
}
