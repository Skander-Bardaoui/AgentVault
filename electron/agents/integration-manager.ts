import type {
  AgentCapabilityDto,
  AgentCapabilitySummaryDto,
  IntegrationStatus,
} from '../channels';
import type { DatabaseService } from '../db/database';
import type { AgentCapabilityService } from './capability-service';
import type { AgentAdapter } from './types';

/**
 * Integrations are evidence-based: the capture service promotes an agent to
 * "integrated" only after both prompts and responses have been persisted.
 */
export class AgentIntegrationManager {
  private readonly adapters = new Map<string, AgentAdapter>();

  constructor(
    private readonly capabilities: AgentCapabilityService,
    private readonly db: DatabaseService,
  ) {}

  register(adapter: AgentAdapter): void {
    this.adapters.set(adapter.agentKey, adapter);
  }

  has(agentKey: string): boolean {
    return this.adapters.has(agentKey);
  }

  getCapabilities(agentKey: string): AgentCapabilityDto[] | null {
    const adapter = this.adapters.get(agentKey);
    return adapter ? adapter.getCapabilities() : null;
  }

  getIntegrationStatus(agentKey: string): IntegrationStatus {
    return this.db.agents.getByAgentKey(agentKey)?.integrationStatus ?? 'not_integrated';
  }

  getCapabilitySummary(agentKey: string): AgentCapabilitySummaryDto | null {
    const adapter = this.adapters.get(agentKey);
    if (!adapter) return null;
    return this.capabilities.summarize(
      adapter.agentKey,
      adapter.name,
      this.getIntegrationStatus(agentKey),
      adapter.getCapabilities(),
    );
  }

  async initialize(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      await adapter.initialize();
    }
  }

  async dispose(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      await adapter.dispose();
    }
  }
}
