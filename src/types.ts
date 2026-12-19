/** Dimension used to group report output. */
export type GroupByMode = 'file' | 'commit';

/** Parsed CLI options controlling search scope, matching, and output. */
export interface CliOptions {
  branch?: string;
  allBranches: boolean;
  ignoreCase: boolean;
  regex: boolean;
  path?: string;
  codeOnly: boolean;
  all: boolean;
  groupBy: GroupByMode;
  json: boolean;
  lineNumbers: boolean;
  fullHash: boolean;
  /** Max commits to analyze (0 = unlimited). */
  maxCommits: number;
  /** Repository root; defaults to the process working directory. */
  cwd?: string;
}

/** Commit identity and release metadata shown for a lifecycle event. */
export interface CommitInfo {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
  /** Earliest tag containing this commit, if any. */
  release: string | null;
  /** Containing branches; present only when scanning all branches. */
  branches?: string[];
}

/** A file touched by a commit; renames and copies have distinct old/new paths. */
export interface FileChange {
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | 'X';
  /** Path before a rename/copy; otherwise the same as `path`. */
  oldPath: string;
  path: string;
}

/** A commit surfaced by the pickaxe search, with its changed files. */
export interface CandidateCommit {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
  files: FileChange[];
}

/** Whether a match occurs in code, a comment, or documentation. */
export type EventCategory = 'CODE' | 'COMMENT' | 'DOC';

/** How the occurrence count changed at a commit. */
export type EventAction = 'Introduced' | 'Removed' | 'Mentioned' | 'Modified';

/** Whole-file lifecycle status for the file touched by an event. */
export type FileStatus = 'created' | 'deleted' | 'modified';

/** One classified occurrence-count change in a file at a commit. */
export interface LifecycleEvent {
  category: EventCategory;
  action: EventAction;
  file: string;
  /** Whether the file itself was created, deleted, or modified in this commit. */
  fileStatus?: FileStatus;
  commit: CommitInfo;
  beforeCount: number;
  afterCount: number;
  /** Signed change in the occurrence count (`afterCount - beforeCount`). */
  delta: number;
  /** 1-based source line numbers where the query matched for this event. */
  lines: number[];
}

/** Lifecycle events for a single file, split by category. */
export interface FileReport {
  file: string;
  codeEvents: LifecycleEvent[];
  commentEvents: LifecycleEvent[];
  docEvents: LifecycleEvent[];
}

/** Lifecycle events grouped under a single commit. */
export interface CommitReport {
  commit: CommitInfo;
  events: LifecycleEvent[];
}

/** Aggregate file and event counts for a report. */
export interface ReportSummary {
  totalFiles: number;
  totalEvents: number;
  codeEvents: number;
  commentEvents: number;
  docEvents: number;
}

/** Complete report payload consumed by the JSON and terminal formatters. */
export interface PickaxeReport {
  query: string;
  options: {
    branch: string;
    allBranches: boolean;
    ignoreCase: boolean;
    regex: boolean;
    path?: string;
    codeOnly: boolean;
    all: boolean;
    groupBy: GroupByMode;
    lineNumbers: boolean;
    fullHash: boolean;
    maxCommits: number;
  };
  summary: ReportSummary;
  files: FileReport[];
  commits: CommitReport[];
}

/** Commit-grouped JSON event omits the redundant parent commit. */
export type JsonCommitEvent = Omit<LifecycleEvent, 'commit'>;

/** File-grouped JSON event omits the redundant parent file. */
export type JsonFileEvent = Omit<LifecycleEvent, 'file'>;

export interface JsonFileReport {
  file: string;
  codeEvents: JsonFileEvent[];
  commentEvents: JsonFileEvent[];
  docEvents: JsonFileEvent[];
}

export interface JsonCommitReport {
  commit: CommitInfo;
  events: JsonCommitEvent[];
}

interface JsonPickaxeReportBase {
  query: string;
  options: PickaxeReport['options'];
  summary: ReportSummary;
}

/** JSON output when grouped by commit (default): includes commits, omits files. */
export interface JsonPickaxeReportByCommit extends JsonPickaxeReportBase {
  commits: JsonCommitReport[];
}

/** JSON output when grouped by file: includes files, omits commits. */
export interface JsonPickaxeReportByFile extends JsonPickaxeReportBase {
  files: JsonFileReport[];
}

export type JsonPickaxeReport = JsonPickaxeReportByCommit | JsonPickaxeReportByFile;
