import type { IntegrationStatus } from '../channels';
import type { DatabaseService } from '../db/database';
import type { AgentDetectionStateUpdate } from '../db/models';
import type { AgentRegistryRecord } from '../db/repositories/agents';
import type { AgentIntegrationManager } from './integration-manager';
import type {
  AgentAdapter,
  AgentRegistryEntry,
  InstallationProbe,
} from './types';

const EMPTY_INSTALLATION: InstallationProbe = {
  installed: false,
  executablePath: null,
  evidence: [],
};

export class AgentRegistryService {
  private readonly adapters = new Map<string, AgentAdapter>();
  private readonly installations = new Map<string, InstallationProbe>();

  constructor(
    private readonly db: DatabaseService,
    private readonly integrations: AgentIntegrationManager,
  ) {}

  register(adapter: AgentAdapter): void {
    this.adapters.set(adapter.agentKey, adapter);
    this.integrations.register(adapter);
  }

  listAdapters(): AgentAdapter[] {
    return [...this.adapters.values()];
  }

  getAdapter(agentKey: string): AgentAdapter | null {
    return this.adapters.get(agentKey) ?? null;
  }

  supports(agentKey: string): boolean {
    return this.adapters.has(agentKey);
  }

  ensureRegistered(): void {
    for (const adapter of this.adapters.values()) {
      this.db.agents.registerAgent({
        agentKey: adapter.agentKey,
        name: adapter.name,
        type: adapter.type,
        integrationStatus: this.integrations.getIntegrationStatus(adapter.agentKey),
      });
    }
  }

  setInstallation(agentKey: string, probe: InstallationProbe): void {
    this.installations.set(agentKey, probe);
  }

  getInstallation(agentKey: string): InstallationProbe {
    return this.installations.get(agentKey) ?? EMPTY_INSTALLATION;
  }

  updateDetection(agentKey: string, update: AgentDetectionStateUpdate): void {
    const record = this.db.agents.getByAgentKey(agentKey);
    if (!record) {
      this.ensureRegistered();
    }
    const current = this.db.agents.getByAgentKey(agentKey);
    if (current) {
      this.db.agents.applyDetection(current.id, update);
    }
  }

  getEntry(agentKey: string): AgentRegistryEntry | null {
    const adapter = this.adapters.get(agentKey);
    if (!adapter) return null;
    let record = this.db.agents.getByAgentKey(agentKey);
    if (!record) {
      this.ensureRegistered();
      record = this.db.agents.getByAgentKey(agentKey);
    }
    if (!record) return null;
    const capabilities =
      this.integrations.getCapabilities(agentKey) ?? adapter.getCapabilities();
    const detectionMethods = record.detectionMethod
      ? record.detectionMethod
          .split(' + ')
          .map((method) => method.trim())
          .filter((method) => method.length > 0)
      : [];
    return {
      agentKey: record.agentKey,
      name: adapter.name,
      type: adapter.type,
      description: adapter.description,
      vendor: adapter.vendor,
      detectionStatus: record.detectionStatus,
      integrationStatus: record.integrationStatus,
      installation: this.getInstallation(agentKey),
      executablePath: record.executablePath,
      activeInstanceCount: this.db.agentInstances.listRunningByAgent(record.id).length,
      firstDetectedAt: record.firstDetectedAt,
      lastDetectedAt: record.lastDetectedAt,
      detectionMethods,
      capabilities,
    };
  }

  listEntries(): AgentRegistryEntry[] {
    const entries: AgentRegistryEntry[] = [];
    for (const agentKey of this.adapters.keys()) {
      const entry = this.getEntry(agentKey);
      if (entry) entries.push(entry);
    }
    return entries.sort((left, right) => left.name.localeCompare(right.name));
  }

  getRecord(agentKey: string): AgentRegistryRecord | null {
    let record = this.db.agents.getByAgentKey(agentKey);
    if (!record) {
      this.ensureRegistered();
      record = this.db.agents.getByAgentKey(agentKey);
    }
    return record;
  }

  getIntegrationStatus(agentKey: string): IntegrationStatus {
    return this.integrations.getIntegrationStatus(agentKey);
  }
}
