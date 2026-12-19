#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import pc from 'picocolors';
import { formatJsonReport } from './output/json.js';
import { formatTerminalReport } from './output/terminal.js';
import {
  generatePickaxeReport,
  GitError,
  ValidationError,
} from './report.js';
import { CliOptions, GroupByMode } from './types.js';

function parseMaxCommits(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new Error(
      `Invalid --max-commits value "${value}". Expected a non-negative integer (0 means unlimited).`,
    );
  }
  return Number(value);
}

export const VERSION = '1.0.0';

/** Builds the Commander CLI program used by the executable entry point. */
export function buildProgram(): Command {
  const program = new Command();

  program
    .name('git-pickaxe-report')
    .description(
      'Generate a structured Git lifecycle report for a string or regex, distinguishing real code from comments.',
    )
    .version(VERSION)
    .argument('<query>', 'Search string or regular expression')
    .option('-b, --branch <name>', 'Search a specific branch (defaults to HEAD)')
    .option(
      '--all-branches',
      'Search across all local and remote branches and include containing branches',
      false,
    )
    .option('-i, --ignore-case', 'Perform case-insensitive matching', false)
    .option(
      '-r, --regex',
      'Treat <query> as a regular expression (git log --pickaxe-regex)',
      false,
    )
    .option(
      '-p, --path <glob>',
      'Restrict search to matching files or globs (e.g. "src/**/*.ts")',
    )
    .option(
      '--code-only',
      'Hide comment/doc matches and show only code lifecycle events',
      false,
    )
    .option(
      '--all',
      'Show all intermediate commits where occurrence count changed',
      false,
    )
    .option(
      '--group-by <mode>',
      'Group output by "commit" (default) or "file"',
      'commit',
    )
    .option(
      '--line-numbers',
      'Show 1-based line numbers for matched occurrences',
      false,
    )
    .option(
      '--full-hash',
      'Show full 40-character commit hashes instead of short hashes',
      false,
    )
    .option(
      '--max-commits <n>',
      'Analyze at most N most recent matching commits (0 = unlimited)',
      parseMaxCommits,
      100,
    )
    .option('--json', 'Output structured JSON for scripting', false)
    .action(async (query: string, rawOpts: Record<string, unknown>) => {
      let options: CliOptions;
      try {
        options = {
          branch: rawOpts.branch as string | undefined,
          allBranches: Boolean(rawOpts.allBranches),
          ignoreCase: Boolean(rawOpts.ignoreCase),
          regex: Boolean(rawOpts.regex),
          path: rawOpts.path as string | undefined,
          codeOnly: Boolean(rawOpts.codeOnly),
          all: Boolean(rawOpts.all),
          groupBy: (rawOpts.groupBy as GroupByMode) ?? 'commit',
          json: Boolean(rawOpts.json),
          lineNumbers: Boolean(rawOpts.lineNumbers),
          fullHash: Boolean(rawOpts.fullHash),
          maxCommits:
            (rawOpts.maxCommits as number | undefined) ?? 100,
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        process.stderr.write(`${pc.red(`Error: ${message}`)}\n`);
        process.exitCode = 1;
        return;
      }

      let interrupted = false;
      const onSigint = () => {
        interrupted = true;
        if (!options.json && process.stderr.isTTY) {
          process.stderr.write('\r\x1b[2K');
        }
        process.exit(130);
      };
      process.once('SIGINT', onSigint);

      try {
        const report = await generatePickaxeReport(query, options);
        if (interrupted) return;
        if (options.json) {
          process.stdout.write(`${formatJsonReport(report)}\n`);
        } else {
          process.stdout.write(`${formatTerminalReport(report)}\n`);
        }
      } catch (err: unknown) {
        if (interrupted) return;
        if (err instanceof ValidationError || err instanceof GitError) {
          process.stderr.write(`${pc.red(`Error: ${err.message}`)}\n`);
          process.exitCode = 1;
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        process.stderr.write(`${pc.red(`Unexpected error: ${message}`)}\n`);
        process.exitCode = 1;
      } finally {
        process.removeListener('SIGINT', onSigint);
      }
    });

  return program;
}

function isExecutedDirectly(): boolean {
  if (!process.argv[1]) return false;
  try {
    const resolvedArgv = pathToFileURL(realpathSync(process.argv[1])).href;
    return import.meta.url === resolvedArgv;
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  const program = buildProgram();
  await program.parseAsync(process.argv);
}
