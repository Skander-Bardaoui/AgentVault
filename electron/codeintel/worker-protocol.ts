import type { AnalysisEngineRequest, AnalysisEngineResult } from './types';

export interface AnalysisWorkerRequest {
  id: number;
  request: AnalysisEngineRequest;
}

export type AnalysisWorkerResponse =
  | { id: number; ok: true; result: AnalysisEngineResult }
  | { id: number; ok: false; error: string };
