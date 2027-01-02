// Shared logic for pnpm scan:deps and scan:image (T-065, NFR-005, TC-112, P-08):
// no known High/Critical dependency or image vulnerability without a recorded, unexpired exception.
import { readFileSync, existsSync } from 'node:fs';

export const BLOCKING = new Set(['high', 'critical']);

/** Today's date as YYYY-MM-DD in UTC. */
export function today(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Parse security/scan-exceptions.json. Each entry needs id, owner, reason and expires (YYYY-MM-DD).
 * Throws on a malformed file so a typo cannot silently disable the scan.
 */
export function loadExceptions(path) {
  if (!existsSync(path)) return [];
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  const list = doc.exceptions;
  if (!Array.isArray(list)) throw new Error(`${path}: "exceptions" must be an array`);
  for (const [i, e] of list.entries()) {
    for (const k of ['id', 'scope', 'owner', 'reason', 'expires']) {
      if (typeof e?.[k] !== 'string' || e[k].trim() === '')
        throw new Error(`${path}: exceptions[${i}].${k} is required`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.expires) || Number.isNaN(Date.parse(e.expires))) {
      throw new Error(`${path}: exceptions[${i}].expires must be YYYY-MM-DD`);
    }
    if (!['deps', 'image'].includes(e.scope))
      throw new Error(`${path}: exceptions[${i}].scope must be deps or image`);
  }
  return list;
}

/** An exception is honoured through its expiry date (inclusive) and not after. */
export function activeException(exceptions, scope, ids, now = new Date()) {
  const day = today(now);
  return exceptions.find((e) => e.scope === scope && ids.includes(e.id) && e.expires >= day);
}

export function expiredExceptions(exceptions, now = new Date()) {
  const day = today(now);
  return exceptions.filter((e) => e.expires < day);
}

/** Normalise `pnpm audit --json` output into findings. */
export function findingsFromPnpmAudit(audit) {
  return Object.values(audit.advisories ?? {}).map((a) => ({
    ids: [a.github_advisory_id, ...(a.cves ?? [])].filter(Boolean),
    pkg: a.module_name,
    severity: String(a.severity).toLowerCase(),
    title: a.title,
    vulnerable: a.vulnerable_versions,
    patched: a.patched_versions,
  }));
}

/** Normalise `trivy image --format json` output into findings. */
export function findingsFromTrivy(report) {
  const out = [];
  for (const r of report.Results ?? []) {
    for (const v of r.Vulnerabilities ?? []) {
      out.push({
        ids: [v.VulnerabilityID].filter(Boolean),
        pkg: `${v.PkgName}@${v.InstalledVersion}`,
        severity: String(v.Severity).toLowerCase(),
        title: v.Title ?? '',
        vulnerable: v.InstalledVersion,
        patched: v.FixedVersion ?? '',
        target: r.Target,
      });
    }
    // TC-111: an embedded secret always blocks, whatever its severity, and is never "unfixed".
    for (const x of r.Secrets ?? []) {
      out.push({
        ids: [x.RuleID ? `secret:${x.RuleID}` : 'secret'],
        pkg: `${r.Target}:${x.StartLine ?? '?'}`,
        severity: 'critical',
        title: `embedded secret (${x.Category ?? x.Title ?? 'unknown'})`,
        vulnerable: '',
        patched: 'remove the secret',
        target: r.Target,
        secret: true,
      });
    }
  }
  return out;
}

/**
 * Split findings into failures (blocking, no active exception), excused, unfixed and non-blocking.
 * Image scope (OS packages): a High/Critical with no fixed version yet is reported as unfixed and
 * does not block (user decision Q-068, 2026-12-25); it blocks as soon as the distribution ships a fix.
 */
export function evaluate(findings, exceptions, scope, now = new Date()) {
  const failures = [];
  const excused = [];
  const unfixed = [];
  const warnings = [];
  for (const f of findings) {
    if (!BLOCKING.has(f.severity)) {
      warnings.push(f);
      continue;
    }
    const ex = activeException(exceptions, scope, f.ids, now);
    if (ex) excused.push({ ...f, exception: ex });
    else if (scope === 'image' && !f.patched) unfixed.push(f);
    else failures.push(f);
  }
  return {
    failures,
    excused,
    unfixed,
    warnings,
    expired: expiredExceptions(exceptions, now).filter((e) => e.scope === scope),
  };
}

export function printResult(title, result) {
  const line = (f) =>
    `${f.severity.toUpperCase().padEnd(8)} ${f.pkg} ${f.ids.join(' ')} ${f.title ?? ''}`.trim();
  console.log(
    `${title}: ${result.failures.length} blocking, ${result.excused.length} excused, ${(result.unfixed ?? []).length} unfixed, ${result.warnings.length} below High`,
  );
  for (const f of result.failures) console.log(`  FAIL    ${line(f)}`);
  for (const f of result.unfixed ?? []) console.log(`  UNFIXED ${line(f)}`);
  for (const f of result.excused) {
    console.log(`  EXCUSED ${line(f)} (owner ${f.exception.owner}, until ${f.exception.expires})`);
  }
  for (const e of result.expired)
    console.log(
      `  EXPIRED exception ${e.id} (owner ${e.owner}, expired ${e.expires}): no longer honoured`,
    );
  for (const f of result.warnings) console.log(`  note    ${line(f)}`);
}
