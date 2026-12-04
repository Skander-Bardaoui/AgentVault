import { workingDirectoryFromCommandLine } from './process-utils';
import type {
  AgentAdapter,
  DetectedProcess,
  IdentificationMatch,
  ProcessSnapshot,
} from './types';

export interface IdentificationCandidate {
  adapter: AgentAdapter;
  match: IdentificationMatch;
  process: ProcessSnapshot;
}

export interface IdentificationResult {
  byAgent: Map<string, IdentificationCandidate[]>;
  identifiedProcessCount: number;
  unidentifiedProcessCount: number;
}

/** One process belongs to at most one agent; ties use the stronger match. */
export class AgentIdentificationService {
  constructor(private readonly adapters: readonly AgentAdapter[]) {}

  identify(processes: readonly ProcessSnapshot[]): IdentificationResult {
    const byAgent = new Map<string, IdentificationCandidate[]>();
    let identifiedProcessCount = 0;
    let unidentifiedProcessCount = 0;

    for (const process of processes) {
      const candidates: IdentificationCandidate[] = [];
      for (const adapter of this.adapters) {
        const match = adapter.identify(process);
        if (match) candidates.push({ adapter, match, process });
      }
      if (candidates.length === 0) {
        unidentifiedProcessCount += 1;
        continue;
      }
      candidates.sort((left, right) => right.match.confidence - left.match.confidence);
      const winner = candidates[0];
      const current = byAgent.get(winner.adapter.agentKey) ?? [];
      current.push(winner);
      byAgent.set(winner.adapter.agentKey, current);
      identifiedProcessCount += 1;
    }

    return { byAgent, identifiedProcessCount, unidentifiedProcessCount };
  }

  toDetectedProcesses(candidates: readonly IdentificationCandidate[]): DetectedProcess[] {
    return candidates.map(({ adapter, match, process }) => ({
      ...process,
      agentKey: adapter.agentKey,
      detectionMethod: match.methods.join(' + '),
      workingDirectory:
        match.workingDirectory ?? workingDirectoryFromCommandLine(process.commandLine),
    }));
  }
}
