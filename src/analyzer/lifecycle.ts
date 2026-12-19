/**
 * Builds the lifecycle report from candidate commits by comparing each file's
 * before/after snapshots, counting matches in code and comments separately,
 * and tracking first introduction, last removal, and first mention per file.
 */

import path from 'node:path';
import {
  CandidateCommit,
  CliOptions,
  CommitInfo,
  CommitReport,
  EventCategory,
  FileReport,
  LifecycleEvent,
} from '../types.js';
import { MetadataResolver } from '../git/metadata.js';
import { getFileContentAtRef } from '../git/pickaxe.js';
import { splitCodeAndComments } from './lexer.js';
import { createQueryMatcher } from './matcher.js';

const DOC_EXTENSIONS = new Set([
  '.md',
  '.mdx',
  '.markdown',
  '.rst',
  '.txt',
  '.adoc',
  '.asciidoc',
]);

const DOC_BASENAMES = new Set([
  'readme',
  'changelog',
  'license',
  'contributing',
  'authors',
]);

function isDocFile(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  const ext = path.extname(base);
  if (DOC_EXTENSIONS.has(ext)) return true;
  return !ext && DOC_BASENAMES.has(base);
}

/** Accumulated per-file history as candidate commits are traversed in order. */
interface FileHistoryState {
  codeFirstIntro: LifecycleEvent | null;
  codeLastRemoval: LifecycleEvent | null;
  lastCodeCount: number;
  allCodeEvents: LifecycleEvent[];
  commentFirstMention: LifecycleEvent | null;
  allCommentEvents: LifecycleEvent[];
  docFirstMention: LifecycleEvent | null;
  allDocEvents: LifecycleEvent[];
}

/**
 * Classifies the occurrence changes in each candidate commit and returns the
 * selected events grouped by file and by commit.
 */
export async function buildLifecycleReport(
  query: string,
  candidates: CandidateCommit[],
  options: CliOptions,
  onProgress?: (current: number, total: number) => void,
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
        docFirstMention: null,
        allDocEvents: [],
      };
      fileStates.set(filePath, state);
    }
    return state;
  };

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    onProgress?.(i + 1, candidates.length);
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

      const fileStatus = !beforeBlob.exists
        ? 'created'
        : !afterBlob.exists
          ? 'deleted'
          : 'modified';

      const docFile = isDocFile(targetPath);
      let beforeCode = 0;
      let afterCode = 0;
      let codeDelta = 0;
      let beforeComment = 0;
      let afterComment = 0;
      let commentDelta = 0;
      let beforeDoc = 0;
      let afterDoc = 0;
      let docDelta = 0;
      let codeLines: number[] = [];
      let commentLines: number[] = [];
      let docLines: number[] = [];

      if (docFile) {
        const beforeText = beforeBlob.exists ? beforeBlob.content : '';
        const afterText = afterBlob.exists ? afterBlob.content : '';
        beforeDoc = matcher.count(beforeText);
        afterDoc = matcher.count(afterText);
        docDelta = afterDoc - beforeDoc;
        if (docDelta !== 0) {
          docLines = afterDoc > 0 ? matcher.lines(afterText) : matcher.lines(beforeText);
        }
      } else {
        const beforeSplit = splitCodeAndComments(
          beforeBlob.content,
          fileChange.oldPath,
        );
        const afterSplit = splitCodeAndComments(afterBlob.content, targetPath);

        // Recount on classified text: a pickaxe hit can leave both counts unchanged.
        beforeCode = matcher.count(beforeSplit.codeText);
        afterCode = matcher.count(afterSplit.codeText);
        codeDelta = afterCode - beforeCode;
        if (codeDelta !== 0) {
          codeLines =
            afterCode > 0
              ? matcher.lines(afterSplit.codeText)
              : matcher.lines(beforeSplit.codeText);
        }

        beforeComment = matcher.count(beforeSplit.commentText);
        afterComment = matcher.count(afterSplit.commentText);
        commentDelta = afterComment - beforeComment;
        if (commentDelta !== 0) {
          commentLines =
            afterComment > 0
              ? matcher.lines(afterSplit.commentText)
              : matcher.lines(beforeSplit.commentText);
        }
      }

      if (codeDelta === 0 && commentDelta === 0 && docDelta === 0) {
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
          fileStatus,
          commit: commitInfo,
          beforeCount: beforeCode,
          afterCount: afterCode,
          delta: codeDelta,
          lines: codeLines,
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
          fileStatus,
          commit: commitInfo,
          beforeCount: beforeComment,
          afterCount: afterComment,
          delta: commentDelta,
          lines: commentLines,
        };

        state.allCommentEvents.push(event);
        if (
          !state.commentFirstMention &&
          ((beforeComment === 0 && afterComment > 0) || commentDelta > 0)
        ) {
          state.commentFirstMention = { ...event, action: 'Mentioned' };
        }
      }

      if (docDelta !== 0 && !options.codeOnly) {
        const action =
          beforeDoc === 0 && afterDoc > 0
            ? 'Mentioned'
            : beforeDoc > 0 && afterDoc === 0
              ? 'Removed'
              : 'Modified';

        const event: LifecycleEvent = {
          category: 'DOC',
          action,
          file: targetPath,
          fileStatus,
          commit: commitInfo,
          beforeCount: beforeDoc,
          afterCount: afterDoc,
          delta: docDelta,
          lines: docLines,
        };

        state.allDocEvents.push(event);
        if (
          !state.docFirstMention &&
          ((beforeDoc === 0 && afterDoc > 0) || docDelta > 0)
        ) {
          state.docFirstMention = { ...event, action: 'Mentioned' };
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
    let docEvents: LifecycleEvent[] = [];

    // The default view keeps only first introduction, latest removal and
    // first mention; --all retains every recorded transition.
    if (options.all) {
      codeEvents = state.allCodeEvents;
      commentEvents = options.codeOnly ? [] : state.allCommentEvents;
      docEvents = options.codeOnly ? [] : state.allDocEvents;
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
      if (!options.codeOnly && state.docFirstMention) {
        docEvents.push(state.docFirstMention);
      }
    }

    if (
      codeEvents.length === 0 &&
      commentEvents.length === 0 &&
      docEvents.length === 0
    ) {
      continue;
    }

    files.push({
      file,
      codeEvents,
      commentEvents,
      docEvents,
    });

    // Index only events selected for the file view so both groupings agree.
    for (const ev of codeEvents) recordForCommitView(ev);
    for (const ev of commentEvents) recordForCommitView(ev);
    for (const ev of docEvents) recordForCommitView(ev);
  }

  files.sort((a, b) => a.file.localeCompare(b.file));

  const commits: CommitReport[] = [];
  const categoryRank = (category: EventCategory): number => {
    if (category === 'CODE') return 0;
    if (category === 'COMMENT') return 1;
    return 2;
  };

  for (const hash of commitOrder) {
    const events = eventsByCommit.get(hash);
    if (!events || events.length === 0) continue;
    events.sort((a, b) => {
      if (a.category !== b.category) {
        return categoryRank(a.category) - categoryRank(b.category);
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
