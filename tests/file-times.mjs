// A node:test reporter that prints one line per test file as the file ends: `file time: <path> <ms> ms`, with ` (failed)` after it when the file failed (GH-60, AC-6).
// `npm test` runs it next to the spec reporter, so the CI log names the file a step waited on and how long each file took. Node reports each test file as a test of nesting 0 whose
// name is the path of the file relative to the working folder, and gives its wall time with the hooks counted. Plain node, no package (ADR 0001); not a test file, so `node --test` does not run it.
import { relative, sep } from 'node:path';

export default async function* fileTimes(source) {
  for await (const event of source) {
    if (event.type !== 'test:complete') continue;
    const { nesting, file, name, details } = event.data;
    if (nesting !== 0 || typeof file !== 'string' || name !== relative(process.cwd(), file).split(sep).join('/')) continue;
    yield `file time: ${name} ${Math.round(details.duration_ms)} ms${details.passed ? '' : ' (failed)'}\n`;
  }
}
