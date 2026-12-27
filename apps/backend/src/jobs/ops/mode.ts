export type OpsMode = 'hourly' | 'refresh';

/** `--mode=hourly` or `--mode=refresh`, alone. Null = the job does nothing and exits 2. */
export function parseMode(args: readonly string[]): OpsMode | null {
  if (args.length !== 1) return null;
  if (args[0] === '--mode=hourly') return 'hourly';
  if (args[0] === '--mode=refresh') return 'refresh';
  return null;
}
