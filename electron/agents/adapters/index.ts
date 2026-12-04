import type { AgentCapabilityService } from '../capability-service';
import type { AgentAdapter } from '../types';
import { ClaudeCodeAdapter } from './claude-code';
import { CursorAdapter } from './cursor';
import { GitHubCopilotAdapter } from './github-copilot';
import { OpenCodeAdapter } from './opencode';
import { QoderAdapter } from './qoder';
import { VsCodeAdapter } from './vscode';

export {
  ClaudeCodeAdapter,
  CursorAdapter,
  GitHubCopilotAdapter,
  OpenCodeAdapter,
  QoderAdapter,
  VsCodeAdapter,
};

export function createDefaultAdapters(capabilities: AgentCapabilityService): AgentAdapter[] {
  return [
    new QoderAdapter(capabilities),
    new OpenCodeAdapter(capabilities),
    new ClaudeCodeAdapter(capabilities),
    new CursorAdapter(capabilities),
    new GitHubCopilotAdapter(capabilities),
    new VsCodeAdapter(capabilities),
  ];
}
