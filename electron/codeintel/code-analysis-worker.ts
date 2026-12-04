import { parentPort } from 'node:worker_threads';
import { CodeAnalysisEngine } from './code-analysis-engine';
import type { AnalysisWorkerRequest, AnalysisWorkerResponse } from './worker-protocol';

if (!parentPort) {
  throw new Error('The code analysis worker must run inside a worker thread.');
}

const engine = new CodeAnalysisEngine();

parentPort.on('message', (message: AnalysisWorkerRequest) => {
  const reply = (response: AnalysisWorkerResponse): void => {
    parentPort?.postMessage(response);
  };
  engine
    .analyze(message.request)
    .then((result) => reply({ id: message.id, ok: true, result }))
    .catch((error: unknown) => {
      reply({
        id: message.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    });
});
