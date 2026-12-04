import fs from 'node:fs';
import type { AgentCapabilityDto } from '../channels';
import { AgentCapabilityService } from './capability-service';
import { workingDirectoryFromCommandLine } from './process-utils';
import type {
  AgentAdapter,
  AgentAdapterContext,
  AgentDefinition,
  AgentEnvironment,
  DetectedProcess,
  IdentificationMatch,
  InstallationProbe,
  ProcessSnapshot,
} from './types';

export interface BaseAdapterOptions {
  definition: AgentDefinition;
  capabilities: AgentCapabilityService;
}

export abstract class BaseAgentAdapter implements AgentAdapter {
  protected readonly definition: AgentDefinition;
  protected readonly capabilityService: AgentCapabilityService;

  constructor(options: BaseAdapterOptions) {
    this.definition = options.definition;
    this.capabilityService = options.capabilities;
  }

  get agentKey(): string {
    return this.definition.agentKey;
  }

  get name(): string {
    return this.definition.name;
  }

  get type(): string {
    return this.definition.type;
  }

  get description(): string {
    return this.definition.description;
  }

  get vendor(): string {
    return this.definition.vendor;
  }

  identify(process: ProcessSnapshot): IdentificationMatch | null {
    return this.matches(process);
  }

  detectRunningInstances(context: AgentAdapterContext): DetectedProcess[] {
    const detected: DetectedProcess[] = [];
    for (const process of context.processes) {
      const match = this.identify(process);
      if (!match) continue;
      detected.push({
        ...process,
        agentKey: this.agentKey,
        detectionMethod: match.methods.join(' + '),
        workingDirectory:
          match.workingDirectory ?? workingDirectoryFromCommandLine(process.commandLine),
      });
    }
    return detected;
  }

  getCapabilities(): AgentCapabilityDto[] {
    return this.capabilityService.build(this.definition);
  }

  detectInstallation(environment: AgentEnvironment): InstallationProbe {
    const evidence: string[] = [];
    let executablePath: string | null = null;
    let installPathFound = false;

    for (const candidate of this.installationCandidates(environment)) {
      if (!candidate) continue;
      let isFile = false;
      try {
        isFile = fs.statSync(candidate).isFile();
      } catch {
        continue;
      }
      installPathFound = true;
      evidence.push(`install-path:${candidate}`);
      if (!executablePath && isFile) {
        executablePath = candidate;
      }
    }
    for (const directory of this.configurationDirectories(environment)) {
      if (!directory) continue;
      if (fs.existsSync(directory)) {
        evidence.push(`config-directory:${directory}`);
      }
    }
    const extra = this.probeExtraEvidence(environment);
    evidence.push(...extra.evidence);
    if (!executablePath && extra.executablePath) {
      executablePath = extra.executablePath;
    }
    const extraInstallEvidence = extra.evidence.some(
      (entry) => entry.startsWith('vscode-extension:') || entry.startsWith('install-path:'),
    );
    return {
      installed: installPathFound || extraInstallEvidence,
      executablePath,
      evidence,
    };
  }

  async initialize(): Promise<void> {}

  async dispose(): Promise<void> {}

  protected abstract matches(process: ProcessSnapshot): IdentificationMatch | null;
  protected abstract installationCandidates(environment: AgentEnvironment): string[];
  protected abstract configurationDirectories(environment: AgentEnvironment): string[];

  protected probeExtraEvidence(_environment: AgentEnvironment): InstallationProbe {
    return { installed: false, executablePath: null, evidence: [] };
  }
}
