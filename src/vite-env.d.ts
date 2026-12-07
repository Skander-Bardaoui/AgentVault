/// <reference types="vite/client" />
import type { AgentVaultApi } from './types/agentvault';

declare global {
  interface Window {
    agentvault?: AgentVaultApi;
  }
}

export {};
