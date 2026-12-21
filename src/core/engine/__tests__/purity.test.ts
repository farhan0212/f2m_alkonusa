import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const engineDirectory = fileURLToPath(new URL('../', import.meta.url));

const FORBIDDEN_DEPENDENCIES = ['react', 'react-dom', 'next', '@prisma/client', 'node:fs', 'node:path'];

const sourceFiles = readdirSync(engineDirectory)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .sort();

describe('Pure Calculation Engine — isolasi framework', () => {
  it('berisi seluruh modul engine yang diwajibkan', () => {
    expect(sourceFiles).toEqual(
      expect.arrayContaining([
        'cashInCalculator.ts',
        'calendarDate.ts',
        'decimal.ts',
        'index.ts',
        'liquidityEngine.ts',
        'paymentTerms.ts',
        'period.ts',
        'poSplitter.ts',
      ]),
    );
  });

  it.each(sourceFiles)('%s tidak mengimpor React, Next.js, Prisma, atau I/O', (file) => {
    const source = readFileSync(`${engineDirectory}${file}`, 'utf8');

    for (const dependency of FORBIDDEN_DEPENDENCIES) {
      expect(source).not.toMatch(new RegExp(`from\\s+['"]${dependency.replace('/', '\\/')}['"]`));
      expect(source).not.toMatch(new RegExp(`require\\(\\s*['"]${dependency.replace('/', '\\/')}['"]`));
    }
  });

  it('tidak memakai kata kunci nama bulan untuk pencocokan periode', () => {
    for (const file of sourceFiles) {
      const source = readFileSync(`${engineDirectory}${file}`, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');

      expect(source).not.toMatch(/['"](JAN|FEB|MAR|APR|MEI|JUN|JUL|AGU|SEP|OKT|NOV|DES)['"]/);
    }
  });
});
