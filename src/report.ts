/**
 * Top-level orchestration: validates options, checks repository state, runs
 * pickaxe discovery and lifecycle analysis, and assembles the final report
 * with its summary counts.
 */

import { buildLifecycleReport } from './analyzer/lifecycle.js';
import { findCandidateCommits } from './git/pickaxe.js';
import {
  assertGitRepo,
  assertRefExists,
  getCurrentBranchLabel,
  GitError,
  hasCommits,
} from './git/runner.js';
import { CliOptions, PickaxeReport } from './types.js';

/** Raised for invalid CLI input or unmet repository preconditions. */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * Validates input, verifies the repository, and returns a complete report;
 * a repository with no commits yields an empty report rather than an error.
 */
export async function generatePickaxeReport(
  query: string,
  options: CliOptions,
): Promise<PickaxeReport> {
  if (!query || query.length === 0) {
    throw new ValidationError('Search query must not be empty.');
  }

  if (options.branch && options.allBranches) {
    throw new ValidationError(
      'Cannot combine --branch and --all-branches. Choose one scope.',
    );
  }

  if (options.groupBy !== 'file' && options.groupBy !== 'commit') {
    throw new ValidationError(
      `Invalid --group-by value "${options.groupBy}". Expected "file" or "commit".`,
    );
  }

  if (!Number.isInteger(options.maxCommits) || options.maxCommits < 0) {
    throw new ValidationError(
      `Invalid --max-commits value "${options.maxCommits}". Expected a non-negative integer (0 means unlimited).`,
    );
  }

  if (options.regex) {
    try {
      new RegExp(query);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ValidationError(`Invalid regular expression "${query}": ${msg}`);
    }
  }

  const cwd = options.cwd ?? process.cwd();
  await assertGitRepo(cwd);

  const repoHasCommits = await hasCommits(cwd);
  // An empty repository is a valid empty report, not a failure.
  if (!repoHasCommits) {
    return {
      query,
      options: {
        branch: options.branch ?? 'HEAD',
        allBranches: options.allBranches,
        ignoreCase: options.ignoreCase,
        regex: options.regex,
        ...(options.path ? { path: options.path } : {}),
        codeOnly: options.codeOnly,
        all: options.all,
        groupBy: options.groupBy,
        lineNumbers: options.lineNumbers,
        fullHash: options.fullHash,
        maxCommits: options.maxCommits,
      },
      summary: {
        totalFiles: 0,
        totalEvents: 0,
        codeEvents: 0,
        commentEvents: 0,
        docEvents: 0,
      },
      files: [],
      commits: [],
    };
  }

  if (options.branch) {
    await assertRefExists(options.branch, cwd);
  }

  // Display label: ALL, the requested branch, or the current HEAD branch.
  const branchLabel = options.allBranches
    ? 'ALL'
    : options.branch ?? (await getCurrentBranchLabel(cwd));

  const normalizedOptions: CliOptions = { ...options, cwd };
  const candidates = await findCandidateCommits(query, normalizedOptions);
  let scopedCandidates = candidates;
  if (options.maxCommits > 0 && candidates.length > options.maxCommits) {
    scopedCandidates = candidates.slice(-options.maxCommits);
    if (!options.json) {
      process.stderr.write(
        `Matched ${candidates.length} commits; analyzing the ${scopedCandidates.length} most recent. Pass --max-commits 0 to scan all.\n`,
      );
    }
  }

  const showProgress = !options.json && Boolean(process.stderr.isTTY);
  const clearProgress = () => {
    if (!showProgress) return;
    process.stderr.write('\r\x1b[2K');
  };
  const onProgress = showProgress
    ? (current: number, total: number) => {
        process.stderr.write(`\r\x1b[2KAnalyzing commits (${current}/${total})...`);
      }
    : undefined;

  let files: PickaxeReport['files'];
  let commits: PickaxeReport['commits'];
  try {
    ({ files, commits } = await buildLifecycleReport(
      query,
      scopedCandidates,
      normalizedOptions,
      onProgress,
    ));
  } finally {
    clearProgress();
  }

  // Counts reflect only the events selected for the final report.
  let codeEvents = 0;
  let commentEvents = 0;
  let docEvents = 0;
  for (const f of files) {
    codeEvents += f.codeEvents.length;
    commentEvents += f.commentEvents.length;
    docEvents += f.docEvents.length;
  }

  return {
    query,
    options: {
      branch: branchLabel,
      allBranches: options.allBranches,
      ignoreCase: options.ignoreCase,
      regex: options.regex,
      ...(options.path ? { path: options.path } : {}),
      codeOnly: options.codeOnly,
      all: options.all,
      groupBy: options.groupBy,
      lineNumbers: options.lineNumbers,
      fullHash: options.fullHash,
      maxCommits: options.maxCommits,
    },
    summary: {
      totalFiles: files.length,
      totalEvents: codeEvents + commentEvents + docEvents,
      codeEvents,
      commentEvents,
      docEvents,
    },
    files,
    commits,
  };
}

export { GitError };
