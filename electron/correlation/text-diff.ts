const MAX_DIFF_LINES = 800;

type DiffOperation = { type: 'context' | 'add' | 'remove'; text: string };

function splitLines(text: string): string[] {
  return text.replace(/\r\n/g, '\n').split('\n');
}

function lcsOperations(before: string[], after: string[]): DiffOperation[] {
  const rows = before.length;
  const columns = after.length;
  const table = new Uint32Array((rows + 1) * (columns + 1));
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      table[row * (columns + 1) + column] =
        before[row] === after[column]
          ? table[(row + 1) * (columns + 1) + column + 1] + 1
          : Math.max(
              table[(row + 1) * (columns + 1) + column],
              table[row * (columns + 1) + column + 1],
            );
    }
  }

  const operations: DiffOperation[] = [];
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    if (before[row] === after[column]) {
      operations.push({ type: 'context', text: before[row] });
      row += 1;
      column += 1;
    } else if (
      table[(row + 1) * (columns + 1) + column] >=
      table[row * (columns + 1) + column + 1]
    ) {
      operations.push({ type: 'remove', text: before[row] });
      row += 1;
    } else {
      operations.push({ type: 'add', text: after[column] });
      column += 1;
    }
  }
  while (row < rows) {
    operations.push({ type: 'remove', text: before[row] });
    row += 1;
  }
  while (column < columns) {
    operations.push({ type: 'add', text: after[column] });
    column += 1;
  }
  return operations;
}

function coarseDiff(before: string[], after: string[]): DiffOperation[] {
  return [
    ...before.map((text) => ({ type: 'remove' as const, text })),
    ...after.map((text) => ({ type: 'add' as const, text })),
  ];
}

/**
 * Minimal line diff used when Git is unavailable. Large inputs fall back to a
 * whole-block replacement instead of allocating an unbounded LCS table.
 */
export function unifiedLineDiff(
  before: string | null,
  after: string | null,
  maxLines = MAX_DIFF_LINES,
): string {
  if (before === null && after === null) return '';
  const beforeLines = before === null ? [] : splitLines(before);
  const afterLines = after === null ? [] : splitLines(after);
  if (before !== null && after !== null && before === after) return '';

  let start = 0;
  while (
    start < beforeLines.length &&
    start < afterLines.length &&
    beforeLines[start] === afterLines[start]
  ) {
    start += 1;
  }
  let endBefore = beforeLines.length;
  let endAfter = afterLines.length;
  while (
    endBefore > start &&
    endAfter > start &&
    beforeLines[endBefore - 1] === afterLines[endAfter - 1]
  ) {
    endBefore -= 1;
    endAfter -= 1;
  }

  const middleBefore = beforeLines.slice(start, endBefore);
  const middleAfter = afterLines.slice(start, endAfter);
  const tooLarge =
    middleBefore.length > maxLines || middleAfter.length > maxLines;
  const operations = tooLarge
    ? coarseDiff(middleBefore, middleAfter)
    : lcsOperations(middleBefore, middleAfter);

  const lines: string[] = ['--- before', '+++ after'];
  if (start > 0) {
    lines.push(` ${beforeLines[start - 1]}`);
  }
  for (const operation of operations) {
    const prefix = operation.type === 'add' ? '+' : operation.type === 'remove' ? '-' : ' ';
    lines.push(`${prefix}${operation.text}`);
  }
  if (endBefore < beforeLines.length) {
    lines.push(` ${beforeLines[endBefore]}`);
  }
  if (tooLarge) {
    lines.push(`# Diff truncated: ${middleBefore.length} -> ${middleAfter.length} changed lines.`);
  }
  return lines.join('\n');
}
