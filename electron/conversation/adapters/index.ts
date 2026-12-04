import type { DatabaseService } from '../../db/database';
import type { AgentConversationAdapter } from '../types';
import { ClaudeCodeConversationAdapter } from './claude-code-transcript';
import { OpenCodeConversationAdapter } from './opencode-plugin-adapter';
import { QoderConversationAdapter } from './qoder-transcript';
import { UnsupportedConversationAdapter } from './unsupported-adapter';

export function createConversationAdapters(
  db: DatabaseService,
  homeDir: string,
): {
  adapters: AgentConversationAdapter[];
  openCode: OpenCodeConversationAdapter;
} {
  const openCode = new OpenCodeConversationAdapter(db, homeDir);
  const adapters: AgentConversationAdapter[] = [
    new QoderConversationAdapter(db, homeDir),
    new ClaudeCodeConversationAdapter(db, homeDir),
    openCode,
    new UnsupportedConversationAdapter(
      'cursor',
      'Cursor',
      'No documented conversation capture mechanism',
      'Not available',
      'Cursor does not document a local conversation export or event API. AgentVault does not read private extension storage.',
    ),
    new UnsupportedConversationAdapter(
      'github-copilot',
      'GitHub Copilot',
      'No documented conversation capture mechanism',
      'Not available',
      'GitHub Copilot does not document an API for conversation content. AgentVault does not read private extension storage.',
    ),
    new UnsupportedConversationAdapter(
      'vscode',
      'VS Code',
      'No documented conversation capture mechanism',
      'Not available',
      'VS Code does not expose AI conversation content to external applications. AgentVault detects the editor only.',
    ),
  ];
  return { adapters, openCode };
}
