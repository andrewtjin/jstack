const rule = 'Publishing a package needs your word.';

const publishers = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'uv', 'poetry']);

export const packagePublish = {
  asks: ({ program, args }) => (publishers.has(program) && args.includes('publish') ? { does: `publishes with ${program}`, rule } : null),
};
