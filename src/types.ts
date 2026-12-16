export type GroupByMode = 'file' | 'commit';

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
  cwd?: string;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
  release: string | null;
  branches?: string[];
}

export interface FileChange {
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U' | 'X';
  oldPath: string;
  path: string;
}

export interface CandidateCommit {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
  files: FileChange[];
}

export type EventCategory = 'CODE' | 'COMMENT';

export type EventAction = 'Introduced' | 'Removed' | 'Mentioned' | 'Modified';

export interface LifecycleEvent {
  category: EventCategory;
  action: EventAction;
  file: string;
  commit: CommitInfo;
  beforeCount: number;
  afterCount: number;
  delta: number;
}

export interface FileReport {
  file: string;
  codeEvents: LifecycleEvent[];
  commentEvents: LifecycleEvent[];
}

export interface CommitReport {
  commit: CommitInfo;
  events: LifecycleEvent[];
}

export interface ReportSummary {
  totalFiles: number;
  totalEvents: number;
  codeEvents: number;
  commentEvents: number;
}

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
  };
  summary: ReportSummary;
  files: FileReport[];
  commits: CommitReport[];
}
