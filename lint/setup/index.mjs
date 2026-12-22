import { gpuQueue } from './gpu-queue.mjs';

// Only files under lint/setup differ from main, so merging main never conflicts.
export default (core) => ({ ...core, outwardAction: { ...core.outwardAction, gpuQueue } });
