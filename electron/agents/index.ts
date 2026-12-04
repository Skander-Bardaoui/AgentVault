export { AgentDetectionService, type AgentDetectionOptions } from './detection-service';
export { WindowsProcessScanner } from './process-scanner';
export { AgentRegistryService } from './registry-service';
export { AgentIdentificationService } from './identification-service';
export { AgentIntegrationManager } from './integration-manager';
export { AgentCapabilityService } from './capability-service';
export { createDefaultAdapters } from './adapters';
export {
  AGENT_SETTING_KEYS,
  loadAgentDetectionConfiguration,
  isAgentDetectionSettingKey,
  parseAgentPollInterval,
  DEFAULT_AGENT_POLL_INTERVAL_MS,
} from './settings';
export {
  createAgentEnvironment,
  workingDirectoryFromCommandLine,
} from './process-utils';
export type {
  AgentAdapter,
  AgentAdapterContext,
  AgentEnvironment,
  AgentScanSummary,
  DetectedProcess,
  IdentificationMatch,
  InstallationProbe,
  ProcessScanResult,
  ProcessScanner,
  ProcessSnapshot,
} from './types';
