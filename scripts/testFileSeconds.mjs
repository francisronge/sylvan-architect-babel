// A node:test reporter that ends a run with the seconds each test file took,
// slowest first. scripts/ciTestShard.mjs prints it in every CI shard, which is
// where that script's weights come from.
import path from 'node:path';

const LISTED = 2;

export default async function* fileSeconds(events) {
  const files = [];
  for await (const { type, data } of events) {
    if (type === 'test:summary' && data.file) files.push([path.basename(data.file), data.duration_ms / 1000]);
  }
  files.sort((a, b) => b[1] - a[1]);
  const listed = files.filter(([, seconds]) => seconds >= LISTED);
  const rest = files.slice(listed.length).reduce((sum, [, seconds]) => sum + seconds, 0);
  yield `Seconds per test file:\n${listed.map(([file, seconds]) => `${seconds.toFixed(1).padStart(7)}  ${file}`).join('\n')}\n`
    + `${rest.toFixed(1).padStart(7)}  in ${files.length - listed.length} files under ${LISTED} s each\n`;
}
