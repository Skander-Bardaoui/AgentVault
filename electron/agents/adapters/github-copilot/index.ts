import fs from 'node:fs';
import path from 'node:path';
import type { AgentCapabilityService } from '../../capability-service';
import { commandLineHas, executableName } from '../../process-utils';
import { BaseAgentAdapter } from '../../base-adapter';
import { agentDefinition } from '../../definitions';
import type {
  AgentEnvironment,
  IdentificationMatch,
  InstallationProbe,
  ProcessSnapshot,
} from '../../types';

const definition = agentDefinition(
  {
    agentKey: 'github-copilot',
    name: 'GitHub Copilot',
    type: 'extension',
    description:
      'GitHub Copilot language-server and CLI processes. Editor extension hosts are not attributed.',
    vendor: 'GitHub',
  },
  'partial',
  'Copilot language-server and CLI processes are detected. Copilot activity inside an editor is not attributed.',
);

function hasCopilotTokens(commandLine: string | null): boolean {
  return (
    commandLineHas(commandLine, '@github\\copilot') ||
    commandLineHas(commandLine, 'copilot-language-server')
  );
}

export class GitHubCopilotAdapter extends BaseAgentAdapter {
  constructor(capabilities: AgentCapabilityService) {
    super({ definition, capabilities });
  }

  protected matches(process: ProcessSnapshot): IdentificationMatch | null {
    const name = executableName(process);
    if (name === 'copilot-language-server.exe') {
      return {
        methods: ['executable-name:copilot-language-server.exe'],
        confidence: 0.98,
        executablePath: process.executablePath,
      };
    }
    if ((name === 'node.exe' || name === 'bun.exe') && hasCopilotTokens(process.commandLine)) {
      return {
        methods: ['command-line:@github/copilot'],
        confidence: 0.84,
        executablePath: process.executablePath,
      };
    }
    return null;
  }

  protected installationCandidates(environment: AgentEnvironment): string[] {
    return [
      path.join(environment.appData, 'npm', 'node_modules', '@github', 'copilot'),
      path.join(environment.appData, 'npm', 'copilot.cmd'),
    ];
  }

  protected configurationDirectories(environment: AgentEnvironment): string[] {
    return [path.join(environment.homeDir, '.copilot')];
  }

  protected probeExtraEvidence(environment: AgentEnvironment): InstallationProbe {
    const evidence: string[] = [];
    const extensionRoots = [
      path.join(environment.homeDir, '.vscode', 'extensions'),
      path.join(environment.homeDir, '.vscode-insiders', 'extensions'),
    ];
    for (const root of extensionRoots) {
      let entries: string[] = [];
      try {
        entries = fs.readdirSync(root);
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.toLowerCase().startsWith('github.copilot')) {
          evidence.push(`vscode-extension:${entry}`);
        }
      }
    }
    return { installed: evidence.length > 0, executablePath: null, evidence };
  }
}
