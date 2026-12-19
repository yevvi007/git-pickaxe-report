import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { formatTerminalReport } from '../src/output/terminal.js';
import { generatePickaxeReport } from '../src/report.js';
import { CliOptions } from '../src/types.js';

const execFileAsync = promisify(execFile);

function stripAnsi(text: string): string {
  return text.replace(/\x1B\[[0-9;]*m/g, '');
}

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    allBranches: false,
    ignoreCase: false,
    regex: false,
    codeOnly: false,
    all: false,
    groupBy: 'commit',
    json: false,
    lineNumbers: false,
    fullHash: false,
    maxCommits: 100,
    ...overrides,
  };
}

async function git(
  cwd: string,
  args: string[],
  envExtra: Record<string, string> = {},
): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Jane Doe',
      GIT_AUTHOR_EMAIL: 'jane@example.com',
      GIT_COMMITTER_NAME: 'Jane Doe',
      GIT_COMMITTER_EMAIL: 'jane@example.com',
      ...envExtra,
    },
  });
  return stdout.trim();
}

describe('git-pickaxe-report integration', () => {
  let repoDir: string;

  before(async () => {
    repoDir = mkdtempSync(path.join(tmpdir(), 'gpr-test-'));
    await git(repoDir, ['init', '-b', 'main']);

    mkdirSync(path.join(repoDir, 'src', 'billing'), { recursive: true });
    const taxFile = path.join(repoDir, 'src', 'billing', 'tax.ts');

    // Commit 1 (v0.9.0): multi-line /* ... */ comment mentioning calculateTax
    writeFileSync(
      taxFile,
      [
        '/*',
        ' * Architecture design note:',
        ' * We plan to add calculateTax in the next milestone.',
        ' */',
        'export const TAX_VERSION = 1;',
        '',
      ].join('\n'),
      'utf8',
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'docs: plan billing module'], {
      GIT_AUTHOR_DATE: '2025-02-01T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-02-01T10:00:00Z',
    });
    await git(repoDir, ['tag', '-a', 'v0.9.0', '-m', 'v0.9.0'], {
      GIT_COMMITTER_DATE: '2025-02-01T10:00:01Z',
    });

    // Commit 2 (v1.0.0): actual code implementation of calculateTax
    writeFileSync(
      taxFile,
      [
        '/*',
        ' * Architecture design note:',
        ' * We plan to add calculateTax in the next milestone.',
        ' */',
        'export const TAX_VERSION = 1;',
        '',
        'export function calculateTax(amount: number): number {',
        '  return amount * 0.2;',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: add tax calculator'], {
      GIT_AUTHOR_DATE: '2025-03-10T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-03-10T10:00:00Z',
    });
    await git(repoDir, ['tag', '-a', 'v1.0.0', '-m', 'v1.0.0'], {
      GIT_COMMITTER_DATE: '2025-03-10T10:00:01Z',
    });

    // Intermediate commit (v1.1.0): modify calculateTax occurrence count in code
    writeFileSync(
      taxFile,
      [
        '/*',
        ' * Architecture design note:',
        ' * We plan to add calculateTax in the next milestone.',
        ' */',
        'export const TAX_VERSION = 2;',
        '',
        'export function calculateTax(amount: number): number {',
        '  return amount * 0.25;',
        '}',
        '',
        'export const defaultTax = calculateTax(100);',
        '',
      ].join('\n'),
      'utf8',
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: add defaultTax helper'], {
      GIT_AUTHOR_DATE: '2025-05-01T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-05-01T10:00:00Z',
    });
    await git(repoDir, ['tag', '-a', 'v1.1.0', '-m', 'v1.1.0'], {
      GIT_COMMITTER_DATE: '2025-05-01T10:00:01Z',
    });

    // Separate feature branch with a different symbol + regex target
    await git(repoDir, ['checkout', '-b', 'feature/async-fetch']);
    const apiFile = path.join(repoDir, 'src', 'api.ts');
    writeFileSync(
      apiFile,
      [
        'export async function fetchUser(id: string) {',
        '  return { id, tax: 0 };',
        '}',
        '',
        'export function featureOnlySymbol() {',
        '  return "feature";',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: add fetchUser on feature branch'], {
      GIT_AUTHOR_NAME: 'Alex Kim',
      GIT_AUTHOR_EMAIL: 'alex@example.com',
      GIT_COMMITTER_NAME: 'Alex Kim',
      GIT_COMMITTER_EMAIL: 'alex@example.com',
      GIT_AUTHOR_DATE: '2025-06-15T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-06-15T10:00:00Z',
    });

    // Switch back to main and delete original calculateTax symbol (v2.0.0)
    await git(repoDir, ['checkout', 'main']);
    writeFileSync(
      taxFile,
      [
        '/*',
        ' * Architecture design note:',
        ' * We plan to add calculateTax in the next milestone.',
        ' */',
        'export const TAX_VERSION = 3;',
        '',
      ].join('\n'),
      'utf8',
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'refactor: move tax to external service'], {
      GIT_AUTHOR_NAME: 'Alex Kim',
      GIT_AUTHOR_EMAIL: 'alex@example.com',
      GIT_COMMITTER_NAME: 'Alex Kim',
      GIT_COMMITTER_EMAIL: 'alex@example.com',
      GIT_AUTHOR_DATE: '2025-08-22T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-08-22T10:00:00Z',
    });
    await git(repoDir, ['tag', '-a', 'v2.0.0', '-m', 'v2.0.0'], {
      GIT_COMMITTER_DATE: '2025-08-22T10:00:01Z',
    });
  });

  after(() => {
    if (repoDir) {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('distinguishes multi-line comment mentions (v0.9.0) from code intro (v1.0.0) and removal (v2.0.0)', async () => {
    const report = await generatePickaxeReport(
      'calculateTax',
      makeOptions({ cwd: repoDir, groupBy: 'file' }),
    );

    assert.equal(report.files.length, 1);
    const taxReport = report.files[0];
    assert.equal(taxReport.file, 'src/billing/tax.ts');

    assert.equal(taxReport.codeEvents.length, 2);
    assert.equal(taxReport.codeEvents[0].action, 'Introduced');
    assert.equal(taxReport.codeEvents[0].commit.release, 'v1.0.0');
    assert.equal(taxReport.codeEvents[0].commit.subject, 'feat: add tax calculator');
    assert.equal(taxReport.codeEvents[0].commit.branches, undefined);

    assert.equal(taxReport.codeEvents[1].action, 'Removed');
    assert.equal(taxReport.codeEvents[1].commit.release, 'v2.0.0');
    assert.equal(taxReport.codeEvents[1].commit.author, 'Alex Kim');

    assert.equal(taxReport.commentEvents.length, 1);
    assert.equal(taxReport.commentEvents[0].action, 'Mentioned');
    assert.equal(taxReport.commentEvents[0].commit.release, 'v0.9.0');

    const terminal = stripAnsi(formatTerminalReport(report));
    assert.match(terminal, /File: src\/billing\/tax\.ts/);
    assert.match(terminal, /\[CODE\] Introduced:/);
    assert.match(terminal, /Release: v1\.0\.0/);
    assert.match(terminal, /\[COMMENT\] Mentioned:/);
    assert.doesNotMatch(terminal, /Branches:/);
  });

  it('supports --code-only and --all intermediate commits', async () => {
    const codeOnlyReport = await generatePickaxeReport(
      'calculateTax',
      makeOptions({ cwd: repoDir, codeOnly: true }),
    );
    assert.equal(codeOnlyReport.files[0].commentEvents.length, 0);
    assert.equal(codeOnlyReport.summary.commentEvents, 0);

    const allEventsReport = await generatePickaxeReport(
      'calculateTax',
      makeOptions({ cwd: repoDir, all: true, codeOnly: true }),
    );
    const actions = allEventsReport.files[0].codeEvents.map((e) => e.action);
    assert.deepEqual(actions, ['Introduced', 'Modified', 'Removed']);
    assert.equal(allEventsReport.files[0].codeEvents[1].commit.release, 'v1.1.0');
  });

  it('isolates current branch by default and discovers other branches with --branch and --all-branches', async () => {
    const defaultReport = await generatePickaxeReport(
      'featureOnlySymbol',
      makeOptions({ cwd: repoDir }),
    );
    assert.equal(defaultReport.files.length, 0);

    const branchReport = await generatePickaxeReport(
      'featureOnlySymbol',
      makeOptions({ cwd: repoDir, branch: 'feature/async-fetch' }),
    );
    assert.equal(branchReport.files.length, 1);
    assert.equal(branchReport.files[0].file, 'src/api.ts');
    assert.equal(branchReport.files[0].codeEvents[0].commit.branches, undefined);

    const allBranchesReport = await generatePickaxeReport(
      'featureOnlySymbol',
      makeOptions({ cwd: repoDir, allBranches: true }),
    );
    assert.equal(allBranchesReport.files.length, 1);
    const branches = allBranchesReport.files[0].codeEvents[0].commit.branches;
    assert.ok(branches && branches.includes('feature/async-fetch'));

    const terminal = stripAnsi(formatTerminalReport(allBranchesReport));
    assert.match(terminal, /\| Branches: .*feature\/async-fetch/);
  });

  it('supports -i case-insensitivity, --regex, --path glob, and --group-by file', async () => {
    const icaseReport = await generatePickaxeReport(
      'calculatetax',
      makeOptions({
        cwd: repoDir,
        ignoreCase: true,
        path: 'src/**/*.ts',
        codeOnly: true,
      }),
    );
    assert.equal(icaseReport.files.length, 1);
    assert.equal(icaseReport.files[0].codeEvents.length, 2);

    const regexReport = await generatePickaxeReport(
      'async\\s+function\\s+fetchUser',
      makeOptions({
        cwd: repoDir,
        regex: true,
        allBranches: true,
        groupBy: 'file',
      }),
    );
    assert.equal(regexReport.commits.length, 1);
    assert.equal(regexReport.commits[0].events[0].file, 'src/api.ts');
    assert.equal(regexReport.commits[0].events[0].action, 'Introduced');

    const fileTerminal = stripAnsi(formatTerminalReport(regexReport));
    assert.match(fileTerminal, /File: src\/api\.ts/);
    assert.match(fileTerminal, /Branches:/);
  });

  it('executes compiled CLI binary cleanly with --json', async () => {
    const binPath = path.resolve(process.cwd(), 'dist', 'index.js');
    const { stdout } = await execFileAsync(
      process.execPath,
      [binPath, 'calculateTax', '--json', '--group-by', 'file'],
      { cwd: repoDir },
    );
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.query, 'calculateTax');
    assert.equal(parsed.summary.totalFiles, 1);
    assert.equal(parsed.options.groupBy, 'file');
    assert.ok(Array.isArray(parsed.files));
    assert.equal('commits' in parsed, false);
    const event = parsed.files[0].codeEvents[0];
    assert.equal(event.commit.release, 'v1.0.0');
    assert.equal('file' in event, false);
    assert.equal(event.commit.subject, 'feat: add tax calculator');
  });

  it('supports --max-commits truncation and --max-commits 0', async () => {
    const limited = await generatePickaxeReport(
      'calculateTax',
      makeOptions({ cwd: repoDir, maxCommits: 1, codeOnly: true, all: true }),
    );
    assert.equal(limited.commits.length, 1);
    assert.equal(limited.commits[0].events[0].commit.release, 'v2.0.0');

    const unlimited = await generatePickaxeReport(
      'calculateTax',
      makeOptions({ cwd: repoDir, maxCommits: 0, codeOnly: true, all: true }),
    );
    const actions = unlimited.files[0].codeEvents.map((e) => e.action);
    assert.deepEqual(actions, ['Introduced', 'Modified', 'Removed']);

    const binPath = path.resolve(process.cwd(), 'dist', 'index.js');
    const limitedCli = await execFileAsync(
      process.execPath,
      [binPath, 'calculateTax', '--max-commits', '1', '--code-only', '--all', '--json'],
      { cwd: repoDir },
    );
    const parsed = JSON.parse(limitedCli.stdout);
    assert.equal(parsed.options.groupBy, 'commit');
    assert.ok(Array.isArray(parsed.commits));
    assert.equal('files' in parsed, false);
    assert.equal(parsed.commits.length, 1);
    assert.equal(parsed.options.maxCommits, 1);
    const event = parsed.commits[0].events[0];
    assert.equal('commit' in event, false);
    assert.equal(event.file, 'src/billing/tax.ts');
    assert.equal(limitedCli.stderr, '');

    const noticeCli = await execFileAsync(
      process.execPath,
      [binPath, 'calculateTax', '--max-commits', '1', '--code-only', '--all'],
      { cwd: repoDir },
    );
    assert.match(
      noticeCli.stderr,
      /Matched \d+ commits; analyzing the 1 most recent\. Pass --max-commits 0 to scan all\./,
    );
  });

  it('supports --line-numbers and --full-hash in JSON and terminal output', async () => {
    const report = await generatePickaxeReport(
      'calculateTax',
      makeOptions({ cwd: repoDir, lineNumbers: true, fullHash: true, groupBy: 'file' }),
    );
    const intro = report.files[0].codeEvents[0];
    assert.match(intro.commit.hash, /^[0-9a-f]{40}$/);
    assert.equal(intro.commit.shortHash.length < intro.commit.hash.length, true);
    assert.deepEqual(intro.lines, [7]);

    const json = JSON.parse(
      (
        await execFileAsync(
          process.execPath,
          [path.resolve(process.cwd(), 'dist', 'index.js'), 'calculateTax', '--json', '--group-by', 'file'],
          { cwd: repoDir },
        )
      ).stdout,
    );
    assert.ok(Array.isArray(json.files[0].codeEvents[0].lines));
    assert.match(json.files[0].codeEvents[0].commit.hash, /^[0-9a-f]{40}$/);
    assert.ok(json.files[0].codeEvents[0].commit.shortHash.length > 0);

    const terminal = stripAnsi(
      formatTerminalReport(
        await generatePickaxeReport(
          'calculateTax',
          makeOptions({ cwd: repoDir, lineNumbers: true, fullHash: true, groupBy: 'file' }),
        ),
      ),
    );
    assert.match(terminal, /Line #s: 7/);
    assert.match(terminal, /\b[0-9a-f]{40}\b/);
  });
});


describe('git-pickaxe-report DOC and binary handling', () => {
  let repoDir: string;

  before(async () => {
    repoDir = mkdtempSync(path.join(tmpdir(), 'gpr-docbin-'));
    await git(repoDir, ['init', '-b', 'main']);
  });

  after(() => {
    if (repoDir) {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('classifies .md matches as DOC', async () => {
    writeFileSync(path.join(repoDir, 'README.md'), '# Project\n\ncalculateTax docs\n', 'utf8');
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'docs: add readme'], {
      GIT_AUTHOR_DATE: '2025-01-01T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-01-01T10:00:00Z',
    });

    const report = await generatePickaxeReport('calculateTax', makeOptions({ cwd: repoDir }));
    const md = report.files.find((f) => f.file === 'README.md');
    assert.ok(md);
    assert.equal(md.codeEvents.length, 0);
    assert.equal(md.commentEvents.length, 0);
    assert.equal(md.docEvents.length, 1);
    assert.equal(md.docEvents[0].category, 'DOC');
    assert.equal(md.docEvents[0].action, 'Mentioned');
    assert.equal(report.summary.docEvents, 1);
  });

  it('classifies .xml comments as COMMENT and tags as CODE', async () => {
    writeFileSync(
      path.join(repoDir, 'config.xml'),
      '<!-- calculateTax note -->\n<config>calculateTax</config>\n',
      'utf8',
    );
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: add xml config'], {
      GIT_AUTHOR_DATE: '2025-01-02T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-01-02T10:00:00Z',
    });

    const report = await generatePickaxeReport('calculateTax', makeOptions({ cwd: repoDir, all: true }));
    const xml = report.files.find((f) => f.file === 'config.xml');
    assert.ok(xml);
    assert.ok(xml.codeEvents.some((e) => e.category === 'CODE'));
    assert.ok(xml.commentEvents.some((e) => e.category === 'COMMENT'));
    assert.equal(xml.docEvents.length, 0);
  });

  it('skips binary/NUL-byte files without errors', async () => {
    writeFileSync(path.join(repoDir, 'blob.bin'), Buffer.from([0x00, 0x01, 0x02, 0x63, 0x61, 0x6c])); // contains NUL
    writeFileSync(path.join(repoDir, 'image.png'), 'calculateTax'); // known binary extension
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'chore: add binary files'], {
      GIT_AUTHOR_DATE: '2025-01-03T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-01-03T10:00:00Z',
    });

    const report = await generatePickaxeReport('calculateTax', makeOptions({ cwd: repoDir }));
    // no throw is the main assertion; binary files should not produce events
    assert.equal(report.files.find((f) => f.file === 'blob.bin'), undefined);
    assert.equal(report.files.find((f) => f.file === 'image.png'), undefined);
  });
});

describe('git-pickaxe-report file lifecycle annotations', () => {
  let repoDir: string;

  before(async () => {
    repoDir = mkdtempSync(path.join(tmpdir(), 'gpr-life-'));
    await git(repoDir, ['init', '-b', 'main']);
  });

  after(() => {
    if (repoDir) {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('marks newly added and deleted files and keeps in-place edits clean', async () => {
    mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    const file = path.join(repoDir, 'src', 'feature.ts');

    writeFileSync(file, 'export const featureFlag = 1;\n', 'utf8');
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'feat: add feature flag'], {
      GIT_AUTHOR_DATE: '2025-04-01T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-04-01T10:00:00Z',
    });

    writeFileSync(file, 'export const featureFlag = 2;\nexport const featureFlagAlias = featureFlag;\n', 'utf8');
    await git(repoDir, ['add', '.']);
    await git(repoDir, ['commit', '-m', 'refactor: tweak feature flag'], {
      GIT_AUTHOR_DATE: '2025-04-02T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-04-02T10:00:00Z',
    });

    await git(repoDir, ['rm', 'src/feature.ts']);
    await git(repoDir, ['commit', '-m', 'chore: remove feature flag'], {
      GIT_AUTHOR_DATE: '2025-04-03T10:00:00Z',
      GIT_COMMITTER_DATE: '2025-04-03T10:00:00Z',
    });

    const report = await generatePickaxeReport(
      'featureFlag',
      makeOptions({ cwd: repoDir, all: true, groupBy: 'commit' }),
    );

    const events = report.commits.flatMap((c) => c.events);
    const created = events.find((e) => e.commit.subject === 'feat: add feature flag');
    const modified = events.find((e) => e.commit.subject === 'refactor: tweak feature flag');
    const deleted = events.find((e) => e.commit.subject === 'chore: remove feature flag');
    assert.ok(created);
    assert.ok(modified);
    assert.ok(deleted);
    assert.equal(created.fileStatus, 'created');
    assert.equal(modified.fileStatus, 'modified');
    assert.equal(deleted.fileStatus, 'deleted');

    const terminal = stripAnsi(formatTerminalReport(report));
    assert.match(terminal, /Introduced[\s\S]{0,120}\(file created\)/);
    assert.match(terminal, /Removed[\s\S]{0,120}\(file deleted\)/);
    assert.doesNotMatch(terminal, /Modified[\s\S]{0,40}\(file created\)/);
    assert.doesNotMatch(terminal, /Modified[\s\S]{0,40}\(file deleted\)/);
    // in-place edit should have no lifecycle annotation
    const modifiedBlock = terminal.split('refactor: tweak feature flag')[1]?.split('chore: remove feature flag')[0] ?? '';
    assert.doesNotMatch(modifiedBlock, /\(file created\)|\(file deleted\)/);

    const fileGrouped = stripAnsi(
      formatTerminalReport(
        await generatePickaxeReport(
          'featureFlag',
          makeOptions({ cwd: repoDir, all: true, groupBy: 'file' }),
        ),
      ),
    );
    assert.match(fileGrouped, /Introduced: .*\(file created\)/);
    assert.match(fileGrouped, /Removed: .*\(file deleted\)/);
  });
});
