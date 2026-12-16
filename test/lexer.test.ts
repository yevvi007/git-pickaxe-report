import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { splitCodeAndComments } from '../src/analyzer/lexer.js';
import { createQueryMatcher } from '../src/analyzer/matcher.js';

describe('splitCodeAndComments lexer', () => {
  it('separates multi-line block comments (/* ... */ and /** ... */) from code', () => {
    const source = [
      '/*',
      ' * Planned API:',
      ' * calculateTax should support regional rates.',
      ' */',
      '/**',
      ' * JSDoc for calculateTax',
      ' */',
      'export function calculateTax(amount: number): number {',
      '  return amount * 0.1;',
      '}',
    ].join('\n');

    const { codeText, commentText } = splitCodeAndComments(source, 'src/tax.ts');
    const matcher = createQueryMatcher('calculateTax', {
      regex: false,
      ignoreCase: false,
    });

    assert.equal(matcher.count(codeText), 1);
    assert.equal(matcher.count(commentText), 2);
  });

  it('tracks single-line // and # comments accurately', () => {
    const tsSource = [
      '// calculateTax is defined below',
      'const x = 1; // calculateTax inline',
      'class Tax { #calculateTax = 0; }',
    ].join('\n');

    const tsResult = splitCodeAndComments(tsSource, 'src/tax.ts');
    const matcher = createQueryMatcher('calculateTax', {
      regex: false,
      ignoreCase: false,
    });
    assert.equal(matcher.count(tsResult.codeText), 1);
    assert.equal(matcher.count(tsResult.commentText), 2);

    const pySource = [
      '# calculateTax helper in python',
      'def calculateTax(x): # compute calculateTax',
      '    return x * 2',
    ].join('\n');

    const pyResult = splitCodeAndComments(pySource, 'tax.py');
    assert.equal(matcher.count(pyResult.codeText), 1);
    assert.equal(matcher.count(pyResult.commentText), 2);
  });

  it('does not treat comment markers inside string or template literals as comments', () => {
    const source = [
      'const a = "/* calculateTax */";',
      "const b = '// calculateTax';",
      'const c = `https://example.com/calculateTax /* not comment */`;',
      'const d = "escaped \\" // calculateTax";',
      'const e = `interp ${/* calculateTax comment */ "ok"}`;',
    ].join('\n');

    const { codeText, commentText } = splitCodeAndComments(source, 'src/urls.ts');
    const matcher = createQueryMatcher('calculateTax', {
      regex: false,
      ignoreCase: false,
    });

    assert.equal(matcher.count(codeText), 4);
    assert.equal(matcher.count(commentText), 1);
  });

  it('handles JS/TS regex literals containing slashes without entering comment mode', () => {
    const source = [
      'const re = /https?:\\/\\/example\\.com\\/\\*calculateTax\\*\\//g;',
      'export function calculateTax() { return 42; }',
    ].join('\n');

    const { codeText, commentText } = splitCodeAndComments(source, 'src/re.ts');
    const matcher = createQueryMatcher('calculateTax', {
      regex: false,
      ignoreCase: false,
    });

    assert.equal(matcher.count(codeText), 2);
    assert.equal(matcher.count(commentText), 0);
  });

  it('prevents unclosed apostrophe on a line from corrupting subsequent lines', () => {
    const source = [
      "let lifetime_hint = 'a;",
      '/* block comment calculateTax */',
      'fn calculateTax() {}',
    ].join('\n');

    const { codeText, commentText } = splitCodeAndComments(source, 'src/lib.rs');
    const matcher = createQueryMatcher('calculateTax', {
      regex: false,
      ignoreCase: false,
    });

    assert.equal(matcher.count(codeText), 1);
    assert.equal(matcher.count(commentText), 1);
  });
});
