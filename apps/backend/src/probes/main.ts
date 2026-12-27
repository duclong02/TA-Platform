// `node dist/probes/main.js --probe=worker` (see cli.ts).
import { runOnCloud, runProbeCli } from './cli.js';

runProbeCli(process.argv.slice(2), process.env, {
  print: (line) => console.log(line),
  run: runOnCloud,
})
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e: unknown) => {
    // The name only: an error message could quote a connection string.
    console.error(JSON.stringify({ probe: 'tc149', error: (e as Error).name }));
    process.exitCode = 1;
  });
