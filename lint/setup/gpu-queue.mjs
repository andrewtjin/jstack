const rule = 'Other sessions wait in the same GPU queue, so its order and its pauses are yours to decide.';

const actions = new Map([
  ['first', 'moves a job to the front of the GPU queue'],
  ['pause', 'pauses the GPU queue'],
  ['resume', 'resumes the GPU queue'],
]);

export const gpuQueue = {
  asks: ({ program, first }) => (program === 'gpu' && actions.has(first) ? { does: actions.get(first), rule } : null),
};
