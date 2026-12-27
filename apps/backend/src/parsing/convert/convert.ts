// convertToPdf (ADR-0011 "Conversion isolation", BE-043 AC1, BE-031): DOC/DOCX → PDF with
// LibreOffice in a fresh profile per job whose settings forbid macros (security level "very high",
// macro execution disabled), headless, through spawnIsolated() under the soffice limits. The
// profile and every file are deleted afterwards. A DOCX is checked for zip bombs first, reading
// only its directory. Every failure on the input is FileUnreadableError (deterministic, no retry).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FileUnreadableError } from '../cv-parser.js';
import { SOFFICE, type ToolLimits } from '../isolation/limits.js';
import { failureKind, spawnIsolated, withPrivateDir } from '../isolation/spawn-isolated.js';
import { checkZip, DEFAULT_ZIP_LIMITS, type ZipLimits } from './zip-guard.js';

/**
 * LibreOffice user settings: MacroSecurityLevel 3 = "Very high" (only trusted locations, and we
 * declare none), DisableMacrosExecution = true (no macro runs at all).
 * https://help.libreoffice.org/latest/en-US/text/shared/optionen/macrosecurity_sl.html
 */
export const MACRO_LOCKDOWN_XCU = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="SecureURL" oor:op="fuse"><value/></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="UseLocking" oor:op="fuse"><value>false</value></prop></item>
</oor:items>
`;

export interface ConvertOptions {
  tool?: ToolLimits;
  zip?: ZipLimits;
}

/** A fresh LibreOffice profile in `dir` with macros locked down; returns its path. */
export async function writeLockedProfile(dir: string): Promise<string> {
  const profile = join(dir, 'lo');
  await mkdir(join(profile, 'user'), { recursive: true });
  await writeFile(join(profile, 'user', 'registrymodifications.xcu'), MACRO_LOCKDOWN_XCU);
  return profile;
}

/** `soffice <args>`: convert `input` to PDF in `outDir` with the given profile. */
export function sofficeArgs(profile: string, outDir: string, input: string): string[] {
  return [
    '--headless',
    '--invisible',
    '--norestore',
    '--nolockcheck',
    '--nodefault',
    '--nologo',
    `-env:UserInstallation=file://${profile}`,
    '--convert-to',
    'pdf',
    '--outdir',
    outDir,
    input,
  ];
}

export async function convertToPdf(
  input: Buffer,
  ext: 'doc' | 'docx',
  o: ConvertOptions = {},
): Promise<Buffer> {
  if (input.length === 0) throw new FileUnreadableError('empty');
  if (ext === 'docx') {
    const z = checkZip(input, o.zip ?? DEFAULT_ZIP_LIMITS);
    if (!z.ok)
      throw new FileUnreadableError(
        z.rule === 'not_zip' || z.rule === 'malformed' ? 'corrupt' : 'bomb',
      );
  }
  const tool = o.tool ?? SOFFICE;
  return withPrivateDir(async (dir) => {
    const profile = await writeLockedProfile(dir);
    const name = `in.${ext}`;
    await writeFile(join(dir, name), input);
    const r = await spawnIsolated(
      'soffice',
      sofficeArgs(profile, join(dir, 'out'), join(dir, name)),
      { dir, timeoutMs: tool.timeoutMs, limits: tool.limits, maxOutputBytes: 64 * 1024 },
    );
    const kind = failureKind(r);
    if (kind === 'limit_time' || kind === 'limit_memory') throw new FileUnreadableError(kind);
    let pdf: Buffer;
    try {
      pdf = await readFile(join(dir, 'out', 'in.pdf'));
    } catch {
      throw new FileUnreadableError('corrupt');
    }
    if (pdf.length === 0 || !pdf.subarray(0, 5).equals(Buffer.from('%PDF-')))
      throw new FileUnreadableError('corrupt');
    return pdf;
  });
}
