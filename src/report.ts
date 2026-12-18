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
  const { files, commits } = await buildLifecycleReport(
    query,
    candidates,
    normalizedOptions,
  );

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
