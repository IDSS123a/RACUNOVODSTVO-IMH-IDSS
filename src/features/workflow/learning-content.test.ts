import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEARNING_LESSONS } from './learning-content';

/** Every source of the application except the guide itself and the tests. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.test.ts') && !name.startsWith('learning-content') ? [path] : [];
  });
}

describe('„Uputstvo za rad“ names only what exists in the application', () => {
  const code = sources(resolve(__dirname, '../..')).map((file) => readFileSync(file, 'utf8')).join('\n');

  it('every button, field or title named in a step is found in the code', () => {
    const missing = LEARNING_LESSONS.flatMap((lesson) => lesson.steps.flatMap((step) => step.labels.filter((label) => !code.includes(label)).map((label) => `${lesson.id}: ${label}`)));
    expect(missing).toEqual([]);
  });

  it('every quoted name in a step is listed among its labels (or is a dynamic button)', () => {
    const quoted = LEARNING_LESSONS.flatMap((lesson) =>
      lesson.steps.flatMap((step) => [...step.text.matchAll(/„([^“]+)“/g)].map((m) => ({ lesson: lesson.id, name: m[1] ?? '', step }))),
    );
    // buttons that show a number or an amount: the stable part is listed instead
    const dynamic = new Set(['Kreiraj … faktura', 'Primijeni …', 'Ispravljeno — biće spremljeno kao …', '+ Upis', 'Na računu: …']);
    const unlisted = quoted.filter((q) => !dynamic.has(q.name) && !q.step.labels.includes(q.name)).map((q) => `${q.lesson}: ${q.name}`);
    expect(unlisted).toEqual([]);
  });

  it('lessons have unique ids, a title, a summary and steps', () => {
    expect(new Set(LEARNING_LESSONS.map((l) => l.id)).size).toBe(LEARNING_LESSONS.length);
    for (const lesson of LEARNING_LESSONS) {
      expect(lesson.title && lesson.summary && lesson.steps.length > 0, lesson.id).toBeTruthy();
    }
  });
});
