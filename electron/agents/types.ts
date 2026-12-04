import type {
  AgentCapabilityDto,
  AgentCapabilityKey,
  AgentCapabilityStatus,
  DetectionStatus,
  IntegrationStatus,
} from '../channels';

export interface ProcessSnapshot {
  processId: number;
  parentProcessId: number | null;
  name: string;
  executablePath: string | null;
  /** Kept in memory for identification only; never persisted. */
  commandLine: string | null;
  /** ISO 8601 process creation time. */
  startedAt: string;
}

export interface ProcessScanResult {
  processes: ProcessSnapshot[];
  errors: string[];
  scannedAt: string;
}

export interface ProcessScanner {
  scan(): Promise<ProcessScanResult>;
}

export interface AgentEnvironment {
  platform: NodeJS.Platform;
  homeDir: string;
  appData: string;
  localAppData: string;
  programFiles: string;
  programFilesX86: string;
}

export interface IdentificationMatch {
  /** Human-readable evidence, e.g. "executable-name:qodercli.exe". */
  methods: string[];
  confidence: number;
  executablePath?: string | null;
  workingDirectory?: string | null;
}

export interface DetectedProcess extends ProcessSnapshot {
  agentKey: string;
  detectionMethod: string;
  workingDirectory: string | null;
}

export interface InstallationProbe {
  installed: boolean;
  executablePath: string | null;
  evidence: string[];
}

export interface AgentAdapterContext {
  processes: ProcessSnapshot[];
  environment: AgentEnvironment;
}

export interface AgentAdapter {
  readonly agentKey: string;
  readonly name: string;
  readonly type: string;
  readonly description: string;
  readonly vendor: string;
  identify(process: ProcessSnapshot): IdentificationMatch | null;
  detectRunningInstances(context: AgentAdapterContext): DetectedProcess[];
  getCapabilities(): AgentCapabilityDto[];
  detectInstallation(environment: AgentEnvironment): InstallationProbe;
  initialize(): Promise<void>;
  dispose(): Promise<void>;
}

export interface AgentDefinition {
  agentKey: string;
  name: string;
  type: string;
  description: string;
  vendor: string;
  defaultCapabilities: Record<AgentCapabilityKey, AgentCapabilityStatus>;
  defaultCapabilityDetails?: Partial<Record<AgentCapabilityKey, string>>;
}

export interface AgentRegistryEntry {
  agentKey: string;
  name: string;
  type: string;
  description: string;
  vendor: string;
  detectionStatus: DetectionStatus;
  integrationStatus: IntegrationStatus;
  installation: InstallationProbe;
  executablePath: string | null;
  activeInstanceCount: number;
  firstDetectedAt: string | null;
  lastDetectedAt: string | null;
  detectionMethods: string[];
  capabilities: AgentCapabilityDto[];
}

export interface AgentScanSummary {
  scannedAt: string;
  scannedProcesses: number;
  detectedAgents: number;
  runningInstances: number;
  stoppedInstances: number;
  errors: string[];
}
