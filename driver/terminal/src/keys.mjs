const plain = { Enter: '\r', Tab: '\t', Escape: '\x1b', Backspace: '\x7f', 'Ctrl-C': '\x03' };
const arrows = { Up: 'A', Down: 'B', Right: 'C', Left: 'D' };

export const keyNames = [...Object.keys(plain), ...Object.keys(arrows)];

export const encodeKey = (name, applicationCursorKeys) =>
  plain[name] ?? (applicationCursorKeys ? '\x1bO' : '\x1b[') + arrows[name];
