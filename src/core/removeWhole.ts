import { chmodSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

/**
 * Deletes a folder or file, whole; true once it is gone. A folder in it
 * that a build or a job left read-only is made writable to its owner, and the delete
 * tried once more.
 */
export function removeAll(path: string): boolean {
  try {
    rmSync(path, { recursive: true, force: true });
    return true;
  } catch {
    // Tried once more below.
  }
  try {
    writable(path);
    rmSync(path, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Deletes a folder or file past whatever in it refuses removal; the answer
 * is the refusals. Node's recursive `rm` answers at the first refusal with
 * its other deletes still running, which would take what the caller writes
 * there next.
 */
export async function removePastRefusals(path: string): Promise<unknown[]> {
  const stat = await lstat(path).catch(() => undefined);
  const refusals: unknown[] = [];
  if (stat?.isDirectory())
    for (const name of await readdir(path).catch(() => [] as string[]))
      refusals.push(...(await removePastRefusals(join(path, name))));
  // A folder that still holds something would add only that it is not empty.
  if (refusals.length > 0) return refusals;
  return rm(path, { recursive: true, force: true }).then(
    () => [],
    (refused: unknown) => [refused],
  );
}

function writable(path: string): void {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) return;
  chmodSync(path, (stat.mode & 0o7777) | 0o700);
  for (const entry of readdirSync(path)) writable(join(path, entry));
}
