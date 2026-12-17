/**
 * Builds the lifecycle report from candidate commits by comparing each file's
 * before/after snapshots, counting matches in code and comments separately,
 * and tracking first introduction, last removal, and first mention per file.
 */

import {
  CandidateCommit,
  CliOptions,
  CommitInfo,
  CommitReport,
  FileReport,
  LifecycleEvent,
} from '../types.js';
import { MetadataResolver } from '../git/metadata.js';
import { getFileContentAtRef } from '../git/pickaxe.js';
import { splitCodeAndComments } from './lexer.js';
import { createQueryMatcher } from './matcher.js';

/** Accumulated per-file history as candidate commits are traversed in order. */
interface FileHistoryState {
  codeFirstIntro: LifecycleEvent | null;
  codeLastRemoval: LifecycleEvent | null;
  lastCodeCount: number;
  allCodeEvents: LifecycleEvent[];
  commentFirstMention: LifecycleEvent | null;
  allCommentEvents: LifecycleEvent[];
}

/**
 * Classifies the occurrence changes in each candidate commit and returns the
 * selected events grouped by file and by commit.
 */
export async function buildLifecycleReport(
  query: string,
  candidates: CandidateCommit[],
  options: CliOptions,
): Promise<{ files: FileReport[]; commits: CommitReport[] }> {
  const matcher = createQueryMatcher(query, {
    regex: options.regex,
    ignoreCase: options.ignoreCase,
  });
  const metadata = new MetadataResolver(options.allBranches, options.cwd);

  const fileStates = new Map<string, FileHistoryState>();
  const commitOrder: string[] = [];
  const commitInfoMap = new Map<string, CommitInfo>();

  const ensureFileState = (filePath: string): FileHistoryState => {
    let state = fileStates.get(filePath);
    if (!state) {
      state = {
        codeFirstIntro: null,
        codeLastRemoval: null,
        lastCodeCount: 0,
        allCodeEvents: [],
        commentFirstMention: null,
        allCommentEvents: [],
      };
      fileStates.set(filePath, state);
    }
    return state;
  };

  for (const candidate of candidates) {
    for (const fileChange of candidate.files) {
      const targetPath = fileChange.path;

      // Added files have no parent snapshot; deleted files have no post-image.
      const beforeBlob =
        fileChange.status === 'A'
          ? { exists: false, isBinary: false, content: '' }
          : await getFileContentAtRef(
              `${candidate.hash}^`,
              fileChange.oldPath,
              options.cwd,
            );

      const afterBlob =
        fileChange.status === 'D'
          ? { exists: false, isBinary: false, content: '' }
          : await getFileContentAtRef(candidate.hash, targetPath, options.cwd);

      if (beforeBlob.isBinary || afterBlob.isBinary) {
        continue;
      }

      const beforeSplit = splitCodeAndComments(
        beforeBlob.content,
        fileChange.oldPath,
      );
      const afterSplit = splitCodeAndComments(afterBlob.content, targetPath);

      // Recount on classified text: a pickaxe hit can leave both counts unchanged.
      const beforeCode = matcher.count(beforeSplit.codeText);
      const afterCode = matcher.count(afterSplit.codeText);
      const codeDelta = afterCode - beforeCode;

      const beforeComment = matcher.count(beforeSplit.commentText);
      const afterComment = matcher.count(afterSplit.commentText);
      const commentDelta = afterComment - beforeComment;

      if (codeDelta === 0 && commentDelta === 0) {
        continue;
      }

      if (!commitInfoMap.has(candidate.hash)) {
        const enriched = await metadata.enrichCommit({
          hash: candidate.hash,
          shortHash: candidate.shortHash,
          author: candidate.author,
          date: candidate.date,
          subject: candidate.subject,
        });
        commitInfoMap.set(candidate.hash, enriched);
        commitOrder.push(candidate.hash);
      }

      const commitInfo = commitInfoMap.get(candidate.hash)!;
      const state = ensureFileState(targetPath);

      if (codeDelta !== 0) {
        state.lastCodeCount = afterCode;
        // Zero -> positive introduces, positive -> zero removes, all else modifies.
        const action =
          beforeCode === 0 && afterCode > 0
            ? 'Introduced'
            : beforeCode > 0 && afterCode === 0
              ? 'Removed'
              : 'Modified';

        const event: LifecycleEvent = {
          category: 'CODE',
          action,
          file: targetPath,
          commit: commitInfo,
          beforeCount: beforeCode,
          afterCount: afterCode,
          delta: codeDelta,
        };

        state.allCodeEvents.push(event);
        // Keep only the earliest commit that raises the code count above zero.
        if (
          !state.codeFirstIntro &&
          ((beforeCode === 0 && afterCode > 0) || codeDelta > 0)
        ) {
          state.codeFirstIntro = { ...event, action: 'Introduced' };
        }
        // Overwrite on each disappearance so the latest removal wins.
        if (beforeCode > 0 && afterCode === 0) {
          state.codeLastRemoval = event;
        }
      }

      // Comment transitions mirror code ones, but first appearance is "Mentioned".
      if (commentDelta !== 0 && !options.codeOnly) {
        const action =
          beforeComment === 0 && afterComment > 0
            ? 'Mentioned'
            : beforeComment > 0 && afterComment === 0
              ? 'Removed'
              : 'Modified';

        const event: LifecycleEvent = {
          category: 'COMMENT',
          action,
          file: targetPath,
          commit: commitInfo,
          beforeCount: beforeComment,
          afterCount: afterComment,
          delta: commentDelta,
        };

        state.allCommentEvents.push(event);
        if (
          !state.commentFirstMention &&
          ((beforeComment === 0 && afterComment > 0) || commentDelta > 0)
        ) {
          state.commentFirstMention = { ...event, action: 'Mentioned' };
        }
      }
    }
  }

  const files: FileReport[] = [];
  const eventsByCommit = new Map<string, LifecycleEvent[]>();

  const recordForCommitView = (event: LifecycleEvent) => {
    let list = eventsByCommit.get(event.commit.hash);
    if (!list) {
      list = [];
      eventsByCommit.set(event.commit.hash, list);
    }
    list.push(event);
  };

  for (const [file, state] of fileStates.entries()) {
    let codeEvents: LifecycleEvent[] = [];
    let commentEvents: LifecycleEvent[] = [];

    // The default view keeps only first introduction, latest removal and
    // first mention; --all retains every recorded transition.
    if (options.all) {
      codeEvents = state.allCodeEvents;
      commentEvents = options.codeOnly ? [] : state.allCommentEvents;
    } else {
      if (state.codeFirstIntro) {
        codeEvents.push(state.codeFirstIntro);
      }
      // A removal is hidden when the symbol still exists at HEAD, unless the
      // search spans branches where the file may have been deleted on one.
      if (
        state.codeLastRemoval &&
        (options.allBranches || state.lastCodeCount === 0)
      ) {
        codeEvents.push(state.codeLastRemoval);
      }
      if (!options.codeOnly && state.commentFirstMention) {
        commentEvents.push(state.commentFirstMention);
      }
    }

    if (codeEvents.length === 0 && commentEvents.length === 0) {
      continue;
    }

    files.push({
      file,
      codeEvents,
      commentEvents,
    });

    // Index only events selected for the file view so both groupings agree.
    for (const ev of codeEvents) recordForCommitView(ev);
    for (const ev of commentEvents) recordForCommitView(ev);
  }

  files.sort((a, b) => a.file.localeCompare(b.file));

  const commits: CommitReport[] = [];
  for (const hash of commitOrder) {
    const events = eventsByCommit.get(hash);
    if (!events || events.length === 0) continue;
    events.sort((a, b) => {
      if (a.category !== b.category) {
        return a.category === 'CODE' ? -1 : 1;
      }
      return a.file.localeCompare(b.file);
    });
    commits.push({
      commit: commitInfoMap.get(hash)!,
      events,
    });
  }

  return { files, commits };
}
