import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function listFiles(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) files.push(...listFiles(full));
    else files.push(full);
  }
  return files;
}

describe('MVP Security & Non-Goal Safety Audit', () => {
  it('never leaks server secrets or private R2 keys in frontend source or build', () => {
    const frontendFiles = listFiles(resolve(process.cwd(), 'frontend/src'));
    for (const file of frontendFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toContain('DEEPSEEK_API_KEY');
      expect(content).not.toContain('GEMINI_API_KEY');
      expect(content).not.toContain('GOOGLE_VISION_API_KEY');
      expect(content).not.toContain('SCRAPPA_API_KEY');
      expect(content).not.toContain('SEED_OFFICER_PASSWORD');
      expect(content).not.toContain('r2_key');
    }

    const distAssetsDir = resolve(process.cwd(), 'dist/assets');
    const distFiles = listFiles(distAssetsDir);
    for (const file of distFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toContain('DEEPSEEK_API_KEY');
      expect(content).not.toContain('GEMINI_API_KEY');
      expect(content).not.toContain('GOOGLE_VISION_API_KEY');
      expect(content).not.toContain('SCRAPPA_API_KEY');
      expect(content).not.toContain('r2_key');
    }
  });

  it('uses parameterized SQL queries in worker routes and libraries', () => {
    const workerFiles = listFiles(resolve(process.cwd(), 'worker'));
    for (const file of workerFiles) {
      const content = readFileSync(file, 'utf8');
      // Only allow safe static template interpolation for WHERE clause builders (already bound with ?)
      const matches = content.match(/\.prepare\(\s*`[^`]*\$\{[^}]+\}[^`]*`\s*\)/g) || [];
      for (const m of matches) {
        expect(m).toContain('${whereSql}');
      }
    }
  });
});
