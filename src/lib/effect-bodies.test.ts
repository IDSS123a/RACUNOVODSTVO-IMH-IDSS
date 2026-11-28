import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * An effect may return only nothing or a clean-up function. A concise arrow body returns whatever its expression
 * returns: in the WebView, `scrollIntoView` returns a promise, React called it as a clean-up and the screen went white
 * („destroy is not a function“, Director's screenshot 2026-11-28). Every effect therefore has a block body.
 */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('effects have a block body', () => {
  it('no useEffect / useLayoutEffect with a concise arrow body', () => {
    const files = sources(resolve(__dirname, '..'));
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${file}:${i + 1}` }))
        .filter(({ line }) => /use(Layout)?Effect\(\(\) => [^{(]/.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });
});
