/** Escapes `%`, `_` and `\` so user input is treated as a literal LIKE pattern. */
export function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

export function placeholders(count: number): string {
  return new Array(count).fill('?').join(', ');
}
