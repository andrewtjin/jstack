import { gpuQueue } from './gpu-queue.mjs';
import { exceptRestarts } from './runpod-restarts.mjs';

// Only files under lint/setup differ from main, so merging main never conflicts.
export default (core) => ({ ...core, outwardAction: { ...core.outwardAction, billableRunpod: exceptRestarts(core.outwardAction.billableRunpod), gpuQueue } });
