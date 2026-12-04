import type {
  AgentCapabilitySummaryDto,
  AgentDetailsDto,
  AgentDetectionState,
  AgentDetectionStatusDto,
  AgentInstanceDto,
  AgentPresenceState,
  DetectedAgentDto,
} from '../channels';
import type { DatabaseService } from '../db/database';
import { NotFoundError } from '../db/errors';
import type { AgentInstanceRecord } from '../db/repositories/agent-instances';
import type { AgentRegistryRecord } from '../db/repositories/agents';
import { createDefaultAdapters } from './adapters';
import { AgentCapabilityService } from './capability-service';
import { AgentIdentificationService } from './identification-service';
import { AgentIntegrationManager } from './integration-manager';
import { createAgentEnvironment } from './process-utils';
import { AgentRegistryService } from './registry-service';
import { WindowsProcessScanner } from './process-scanner';
import {
  loadAgentDetectionConfiguration,
  AGENT_SETTING_KEYS,
  type AgentDetectionConfiguration,
} from './settings';
import type {
  AgentAdapter,
  AgentEnvironment,
  AgentRegistryEntry,
  AgentScanSummary,
  DetectedProcess,
  ProcessScanner,
} from './types';

export interface AgentDetectionOptions {
  scanner?: ProcessScanner;
  environment?: AgentEnvironment;
  adapters?: AgentAdapter[];
  polling?: boolean;
}

const MAX_ERRORS = 10;

export class AgentDetectionService {
  private readonly capabilityService: AgentCapabilityService;
  private readonly integrationManager: AgentIntegrationManager;
  private readonly registry: AgentRegistryService;
  private readonly identification: AgentIdentificationService;
  private readonly scanner: ProcessScanner;
  private readonly environment: AgentEnvironment;
  private readonly pollingEnabled: boolean;

  private configuration: AgentDetectionConfiguration;
  private enabled = false;
  private scanning = false;
  private activeScan: Promise<AgentScanSummary> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private initialized = false;
  private disposed = false;
  private scanCount = 0;
  private lastScanAt: string | null = null;
  private lastErrors: string[] = [];

  constructor(private readonly db: DatabaseService, options: AgentDetectionOptions = {}) {
    this.capabilityService = new AgentCapabilityService();
    this.integrationManager = new AgentIntegrationManager(this.capabilityService, db);
    this.registry = new AgentRegistryService(db, this.integrationManager);
    const adapters =
      options.adapters ?? createDefaultAdapters(this.capabilityService);
    for (const adapter of adapters) {
      this.registry.register(adapter);
    }
    this.identification = new AgentIdentificationService(adapters);
    this.scanner = options.scanner ?? new WindowsProcessScanner();
    this.environment = options.environment ?? createAgentEnvironment();
    this.pollingEnabled = options.polling !== false;
    this.configuration = loadAgentDetectionConfiguration(db);
  }

  async initialize(): Promise<void> {
    if (this.initialized || this.disposed) return;
    this.initialized = true;
    this.registry.ensureRegistered();
    await this.integrationManager.initialize();
    this.db.agentInstances.markAllRunningStopped(new Date().toISOString());
    this.configuration = loadAgentDetectionConfiguration(this.db);
    this.enabled = this.configuration.enabled;
    if (this.enabled) {
      await this.refresh();
      this.scheduleNext();
    }
  }

  reloadConfiguration(): void {
    const wasEnabled = this.enabled;
    const previous = this.configuration;
    this.configuration = loadAgentDetectionConfiguration(this.db);
    if (this.disposed) return;
    if (!this.configuration.enabled) {
      this.enabled = false;
      this.clearTimer();
      return;
    }
    this.enabled = true;
    if (!this.initialized) return;
    if (!wasEnabled) {
      void this.refresh().finally(() => this.scheduleNext());
    } else if (previous.pollIntervalMs !== this.configuration.pollIntervalMs) {
      this.scheduleNext();
    }
  }

  async setEnabled(enabled: boolean): Promise<AgentDetectionStatusDto> {
    this.db.settings.set(AGENT_SETTING_KEYS.enabled, enabled ? 'true' : 'false');
    if (enabled) {
      this.enabled = true;
      this.configuration = { ...this.configuration, enabled: true };
      await this.refresh();
      this.scheduleNext();
    } else {
      this.enabled = false;
      this.configuration = { ...this.configuration, enabled: false };
      this.clearTimer();
    }
    return this.getStatus();
  }

  async refresh(): Promise<AgentScanSummary | null> {
    if (!this.enabled || this.disposed) {
      return null;
    }
    if (this.activeScan) {
      return this.activeScan;
    }
    this.activeScan = this.performScan().finally(() => {
      this.activeScan = null;
    });
    return this.activeScan;
  }

  listDetectedAgents(): DetectedAgentDto[] {
    const agents: DetectedAgentDto[] = [];
    for (const entry of this.registry.listEntries()) {
      const agent = this.toAgentDto(entry);
      if (agent) agents.push(agent);
    }
    return agents;
  }

  getDetectedAgent(agentKey: string): DetectedAgentDto {
    const entry = this.requireEntry(agentKey);
    const agent = this.toAgentDto(entry);
    if (!agent) throw new NotFoundError('Agent not found.');
    return agent;
  }

  getAgentDetails(agentKey: string): AgentDetailsDto {
    const entry = this.requireEntry(agentKey);
    const agent = this.toAgentDto(entry);
    if (!agent) throw new NotFoundError('Agent not found.');
    return { agent, instances: this.listInstances(agentKey) };
  }

  listInstances(agentKey: string): AgentInstanceDto[] {
    const entry = this.requireEntry(agentKey);
    const record = this.requireRecord(agentKey);
    return this.db.agentInstances
      .listByAgent(record.id, 25)
      .map((instance) => this.toInstanceDto(instance, entry, record));
  }

  getCapabilities(agentKey: string): AgentCapabilitySummaryDto {
    this.requireEntry(agentKey);
    const summary = this.integrationManager.getCapabilitySummary(agentKey);
    if (!summary) throw new NotFoundError('Agent not found.');
    return summary;
  }

  getStatus(): AgentDetectionStatusDto {
    const agents = this.listDetectedAgents();
    const runningInstances = agents.reduce(
      (total, agent) => total + agent.activeInstanceCount,
      0,
    );
    const state: AgentDetectionState = !this.enabled
      ? 'disabled'
      : this.lastErrors.length > 0 && this.scanCount > 0
        ? 'error'
        : 'active';
    return {
      state,
      enabled: this.enabled,
      scanning: this.scanning,
      lastScanAt: this.lastScanAt,
      pollIntervalMs: this.configuration.pollIntervalMs,
      scanCount: this.scanCount,
      supportedAgents: this.registry.listAdapters().length,
      detectedAgents: agents.filter((agent) => agent.activeInstanceCount > 0).length,
      runningInstances,
      errors: [...this.lastErrors],
    };
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.enabled = false;
    this.clearTimer();
    await this.integrationManager.dispose();
  }

  private async performScan(): Promise<AgentScanSummary> {
    this.scanning = true;
    const errors: string[] = [];
    let scannedProcesses = 0;
    let detectedAgents = 0;
    let runningInstances = 0;
    let stoppedInstances = 0;
    let scannedAt = new Date().toISOString();

    try {
      const scan = await this.scanner.scan();
      scannedAt = scan.scannedAt;
      this.lastScanAt = scan.scannedAt;
      scannedProcesses = scan.processes.length;
      errors.push(...scan.errors);

      const identification = this.identification.identify(scan.processes);
      for (const adapter of this.registry.listAdapters()) {
        const record = this.registry.getRecord(adapter.agentKey);
        if (!record) continue;
        let installation = this.registry.getInstallation(adapter.agentKey);
        try {
          installation = adapter.detectInstallation(this.environment);
          this.registry.setInstallation(adapter.agentKey, installation);
        } catch (error) {
          errors.push(`${adapter.name}: ${this.errorMessage(error)}`);
        }

        let detected: DetectedProcess[] = [];
        try {
          const assigned = identification.byAgent.get(adapter.agentKey) ?? [];
          detected = adapter.detectRunningInstances({
            processes: assigned.map((candidate) => candidate.process),
            environment: this.environment,
          });
        } catch (error) {
          errors.push(`${adapter.name}: ${this.errorMessage(error)}`);
        }

        const identities = new Set<string>();
        const methods = new Set<string>();
        let firstExecutable: string | null = null;
        for (const process of detected) {
          if (!firstExecutable) firstExecutable = process.executablePath;
          identities.add(`${process.processId}:${process.startedAt}`);
          for (const method of process.detectionMethod.split(' + ')) {
            if (method.trim()) methods.add(method.trim());
          }
          this.db.agentInstances.upsertDetected(record.id, {
            agentId: record.id,
            processId: process.processId,
            processName: process.name,
            executablePath: process.executablePath,
            workingDirectory: process.workingDirectory,
            parentProcessId: process.parentProcessId,
            processStartedAt: process.startedAt,
            detectionMethod: process.detectionMethod || 'unknown',
            firstDetectedAt: scan.scannedAt,
            lastDetectedAt: scan.scannedAt,
          });
        }

        stoppedInstances += this.db.agentInstances.reconcileAgent(
          record.id,
          identities,
          scan.scannedAt,
        );

        this.registry.updateDetection(adapter.agentKey, {
          detectionStatus: detected.length > 0 ? 'detected' : 'not_detected',
          integrationStatus: this.registry.getIntegrationStatus(adapter.agentKey),
          executablePath: firstExecutable ?? installation.executablePath,
          detectionMethod: methods.size > 0 ? [...methods].join(' + ') : undefined,
          detectedAt: scan.scannedAt,
        });

        const activeCount = this.db.agentInstances.listRunningByAgent(record.id).length;
        if (activeCount > 0) {
          detectedAgents += 1;
          runningInstances += activeCount;
        }
      }
    } catch (error) {
      errors.push(`Agent scan failed: ${this.errorMessage(error)}`);
    } finally {
      this.scanning = false;
    }

    this.scanCount += 1;
    this.lastScanAt = scannedAt;
    this.lastErrors =
      errors.length > 0
        ? errors.slice(0, MAX_ERRORS).map((error) => error.slice(0, 300))
        : [];

    return {
      scannedAt,
      scannedProcesses,
      detectedAgents,
      runningInstances,
      stoppedInstances,
      errors: [...this.lastErrors],
    };
  }

  private scheduleNext(): void {
    this.clearTimer();
    if (!this.enabled || !this.pollingEnabled || this.disposed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh().finally(() => this.scheduleNext());
    }, this.configuration.pollIntervalMs);
    this.timer.unref?.();
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private requireEntry(agentKey: string): AgentRegistryEntry {
    const entry = this.registry.getEntry(agentKey);
    if (!entry) throw new NotFoundError('Agent not found.');
    return entry;
  }

  private requireRecord(agentKey: string): AgentRegistryRecord {
    const record = this.registry.getRecord(agentKey);
    if (!record) throw new NotFoundError('Agent not found.');
    return record;
  }

  private toAgentDto(entry: AgentRegistryEntry): DetectedAgentDto | null {
    const record = this.registry.getRecord(entry.agentKey);
    if (!record) return null;
    const running = this.db.agentInstances.listRunningByAgent(record.id);
    const latest = running[0] ?? null;
    const state: AgentPresenceState =
      running.length > 0
        ? 'running'
        : entry.installation.installed
          ? 'installed'
          : 'not_detected';
    return {
      recordId: record.id,
      agentKey: entry.agentKey,
      name: entry.name,
      type: entry.type,
      description: entry.description,
      vendor: entry.vendor,
      state,
      installed: entry.installation.installed,
      detectionStatus: entry.detectionStatus,
      integrationStatus: entry.integrationStatus,
      executablePath:
        latest?.executablePath ??
        entry.installation.executablePath ??
        entry.executablePath,
      workingDirectory: latest?.workingDirectory ?? null,
      activeInstanceCount: running.length,
      firstDetectedAt: entry.firstDetectedAt,
      lastDetectedAt: entry.lastDetectedAt,
      detectionMethods: entry.detectionMethods,
      capabilities: entry.capabilities,
    };
  }

  private toInstanceDto(
    instance: AgentInstanceRecord,
    entry: AgentRegistryEntry,
    record: AgentRegistryRecord,
  ): AgentInstanceDto {
    return {
      id: instance.id,
      agentId: record.id,
      agentKey: entry.agentKey,
      agentName: entry.name,
      processId: instance.processId,
      processName: instance.processName,
      executablePath: instance.executablePath,
      workingDirectory: instance.workingDirectory,
      parentProcessId: instance.parentProcessId,
      detectionMethod: instance.detectionMethod,
      processStartedAt: instance.processStartedAt,
      firstDetectedAt: instance.firstDetectedAt,
      lastDetectedAt: instance.lastDetectedAt,
      status: instance.status,
      stoppedAt: instance.stoppedAt,
    };
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
