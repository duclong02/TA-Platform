#!/usr/bin/env node
import { writeFileSync, mkdirSync, createWriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { OutDir } from './manifest.ts';
import { generateCvs } from './gen-cvs.ts';
import { generatePhotos } from './photos.ts';
import { generateEdgeFiles } from './edge.ts';
import { makeUsers } from './users.ts';
import { makeTalent, talentToApiJson, talentsSql } from './talents.ts';
import { LAYOUTS, type Layout } from './cv.ts';
import { verifyManifest } from './verify.ts';
import { MARKER } from './constants.ts';

const USAGE = `synthdata <command> [options]   (all data is synthetic; "${MARKER}")

  talents    --count N --seed S --format sql|json [--out FILE] [--canary-in-name]
  cvs        --count N --seed S [--layouts all|single,two-column,ats,compact,long] --out DIR
             [--defects] [--formats pdf,docx,doc] [--canary-in-name] [--text-layer present|absent|mixed]
  photos     --from DIR --seed S [--out DIR]
  edge-files --out DIR
  users      --seed S [--out FILE]
  verify     [--manifest FILE]      (default: tests/fixtures/synthetic/manifest.json)
`;

function parse(argv: string[]): { cmd: string; flags: Map<string, string> } {
  const args = argv.filter((a, i) => !(a === '--' && i <= 1));
  const cmd = args[0] ?? '';
  const flags = new Map<string, string>();
  for (let i = 1; i < args.length; i++) {
    const a = args[i] as string;
    if (!a.startsWith('--')) throw new Error(`unexpected argument: ${a}`);
    const key = a.slice(2);
    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) flags.set(key, 'true');
    else {
      flags.set(key, next);
      i++;
    }
  }
  return { cmd, flags };
}

const num = (f: Map<string, string>, k: string, def?: number): number => {
  const v = f.get(k);
  if (v === undefined) {
    if (def === undefined) throw new Error(`--${k} is required`);
    return def;
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${k} must be a non-negative integer`);
  return n;
};
const need = (f: Map<string, string>, k: string): string => {
  const v = f.get(k);
  if (!v || v === 'true') throw new Error(`--${k} is required`);
  return v;
};

async function main(): Promise<number> {
  const { cmd, flags } = parse(process.argv.slice(2));
  switch (cmd) {
    case 'talents': {
      const count = num(flags, 'count');
      const seed = num(flags, 'seed');
      const format = flags.get('format') ?? 'sql';
      const opts = { seed, canaryInName: flags.has('canary-in-name') };
      const outPath = flags.get('out');
      const sink = outPath ? createWriteStream(resolve(outPath)) : process.stdout;
      if (outPath) mkdirSync(dirname(resolve(outPath)), { recursive: true });
      if (format === 'sql') for (const part of talentsSql(opts, count)) sink.write(part);
      else if (format === 'json') {
        sink.write('[\n');
        for (let i = 0; i < count; i++)
          sink.write(`${i ? ',\n' : ''}${JSON.stringify(talentToApiJson(makeTalent(opts, i)))}`);
        sink.write('\n]\n');
      } else throw new Error('--format must be sql or json');
      if (outPath)
        await new Promise<void>((r) => (sink as ReturnType<typeof createWriteStream>).end(r));
      return 0;
    }
    case 'cvs': {
      const out = new OutDir(resolve(need(flags, 'out')));
      const lv = flags.get('layouts') ?? 'all';
      const layouts = (lv === 'all' ? [...LAYOUTS] : lv.split(',')) as Layout[];
      for (const l of layouts) if (!LAYOUTS.includes(l)) throw new Error(`unknown layout: ${l}`);
      const formats = new Set((flags.get('formats') ?? 'pdf,docx').split(',')) as Set<
        'pdf' | 'docx' | 'doc'
      >;
      const seed = num(flags, 'seed');
      await generateCvs(out, {
        count: num(flags, 'count'),
        seed,
        layouts,
        defects: flags.has('defects'),
        formats,
        canaryInName: flags.has('canary-in-name'),
        forceTextLayer:
          (flags.get('text-layer') as 'present' | 'absent' | 'mixed' | undefined) ?? null,
      });
      out.writeManifest('manifest.json', { command: 'cvs', seed, count: num(flags, 'count') });
      return 0;
    }
    case 'photos': {
      const from = resolve(need(flags, 'from'));
      const out = new OutDir(resolve(flags.get('out') ?? join(from, 'photos')));
      const seed = num(flags, 'seed');
      await generatePhotos(out, from, seed);
      out.writeManifest('manifest.json', { command: 'photos', seed });
      return 0;
    }
    case 'edge-files': {
      const out = new OutDir(resolve(need(flags, 'out')));
      await generateEdgeFiles(out);
      out.writeManifest('manifest.json', { command: 'edge-files' });
      return 0;
    }
    case 'users': {
      const text = JSON.stringify(makeUsers(num(flags, 'seed')), null, 2) + '\n';
      const o = flags.get('out');
      if (o) {
        mkdirSync(dirname(resolve(o)), { recursive: true });
        writeFileSync(resolve(o), text);
      } else process.stdout.write(text);
      return 0;
    }
    case 'verify': {
      const r = verifyManifest(
        resolve(flags.get('manifest') ?? 'tests/fixtures/synthetic/manifest.json'),
      );
      for (const e of r.errors) console.error(`fixtures:verify: ${e}`);
      console.log(
        r.ok
          ? `fixtures:verify OK (${r.checked} files)`
          : `fixtures:verify FAILED (${r.errors.length} problems)`,
      );
      return r.ok ? 0 : 1;
    }
    default:
      console.error(USAGE);
      return cmd === '' || cmd === 'help' ? 0 : 2;
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`synthdata: ${(err as Error).message}`);
    process.exit(2);
  },
);
