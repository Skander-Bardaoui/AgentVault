import path from 'node:path';
import type { AgentCapabilityService } from '../../capability-service';
import {
  executableName,
  isElectronHelper,
  pathHasSegment,
} from '../../process-utils';
import { BaseAgentAdapter } from '../../base-adapter';
import { agentDefinition } from '../../definitions';
import type { AgentEnvironment, IdentificationMatch, ProcessSnapshot } from '../../types';

const definition = agentDefinition(
  {
    agentKey: 'qoder',
    name: 'Qoder',
    type: 'cli',
    description:
      'Qoder CLI and desktop processes launched from the Qoder installation directory.',
    vendor: 'Qoder',
    capabilityOverrides: {
      session_detection: 'supported',
      prompt_capture: 'supported',
      response_capture: 'supported',
      tool_execution_events: 'partial',
    },
    capabilityDetails: {
      session_detection:
        'Official Qoder JSONL session transcripts under ~/.qoder/projects are tailed incrementally.',
      prompt_capture:
        'Human-authored user messages are read from official Qoder JSONL session transcripts.',
      response_capture:
        'Assistant text is accumulated from the same official Qoder session transcripts.',
      tool_execution_events:
        'Tool names and start/completion markers are available, but tool inputs and outputs are not stored.',
    },
  },
  'supported',
  'Qoder CLI processes (qodercli.exe) are detected through read-only process inspection.',
);

export class QoderAdapter extends BaseAgentAdapter {
  constructor(capabilities: AgentCapabilityService) {
    super({ definition, capabilities });
  }

  protected matches(process: ProcessSnapshot): IdentificationMatch | null {
    const name = executableName(process);
    const executablePath = process.executablePath;

    if (name === 'qodercli.exe') {
      return {
        methods: ['executable-name:qodercli.exe'],
        confidence: 0.99,
        executablePath,
      };
    }

    if (name === 'qoder.exe') {
      if (isElectronHelper(process.commandLine)) {
        return null;
      }
      const context =
        pathHasSegment(executablePath, 'qoder') ||
        pathHasSegment(executablePath, '.qoder');
      if (!context) return null;
      return {
        methods: [
          'executable-name:qoder.exe',
          pathHasSegment(executablePath, '.qoder')
            ? 'install-path:.qoder'
            : 'install-path:qoder',
        ],
        confidence: 0.94,
        executablePath,
      };
    }

    return null;
  }

  protected installationCandidates(environment: AgentEnvironment): string[] {
    return [
      path.join(environment.homeDir, '.qoder', 'bin', 'qodercli', 'qodercli.exe'),
      path.join(environment.localAppData, 'Programs', 'Qoder', 'Qoder.exe'),
      path.join(environment.programFiles, 'Qoder', 'Qoder.exe'),
      path.join(environment.programFilesX86, 'Qoder', 'Qoder.exe'),
    ];
  }

  protected configurationDirectories(environment: AgentEnvironment): string[] {
    return [path.join(environment.homeDir, '.qoder')];
  }
}
