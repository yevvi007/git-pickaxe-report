/**
 * Resolves per-commit release tags and containing branches via git, caching
 * results by hash so each reported commit is queried only once.
 */

import { CommitInfo } from '../types.js';
import { execGit } from './runner.js';

/** Release/branch information resolved for a commit. */
export interface CommitMetadata {
  release: string | null;
  branches?: string[];
}

/** Caching resolver that enriches basic commit data with release and branches. */
export class MetadataResolver {
  private readonly cache = new Map<string, CommitMetadata>();

  constructor(
    private readonly includeBranches: boolean,
    private readonly cwd?: string,
  ) {}

  /** Attaches the cached release tag and, when enabled, containing branches. */
  async enrichCommit(base: {
    hash: string;
    shortHash: string;
    author: string;
    date: string;
    subject: string;
  }): Promise<CommitInfo> {
    let meta = this.cache.get(base.hash);
    if (!meta) {
      meta = await this.resolve(base.hash);
      this.cache.set(base.hash, meta);
    }

    const info: CommitInfo = {
      hash: base.hash,
      shortHash: base.shortHash,
      author: base.author,
      date: base.date,
      subject: base.subject,
      release: meta.release,
    };

    if (this.includeBranches && meta.branches) {
      info.branches = meta.branches;
    }

    return info;
  }

  private async resolve(hash: string): Promise<CommitMetadata> {
    const release = await this.getEarliestReleaseTag(hash);
    if (!this.includeBranches) {
      return { release };
    }
    const branches = await this.getContainingBranches(hash);
    return { release, branches };
  }

  private async getEarliestReleaseTag(hash: string): Promise<string | null> {
    try {
      // Primary sort: creatordate (earliest first). Secondary tie-breaker: version:refname.
      const out = await execGit(
        ['tag', '--contains', hash, '--sort=version:refname', '--sort=creatordate'],
        this.cwd,
      );
      const tags = out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      return tags.length > 0 ? tags[0] : null;
    } catch {
      return null;
    }
  }

  private async getContainingBranches(hash: string): Promise<string[]> {
    try {
      const out = await execGit(['branch', '-a', '--contains', hash], this.cwd);
      const seen = new Set<string>();
      for (const rawLine of out.split(/\r?\n/)) {
        const line = rawLine.replace(/^\*?\s+/, '').trim();
        if (!line) continue;
        // Skip symbolic refs such as "remotes/origin/HEAD -> origin/main"
        if (line.includes(' -> ')) continue;
        // Skip detached HEAD synthetic entries
        if (line.startsWith('(HEAD detached')) continue;

        const normalized = line.startsWith('remotes/') ? line.slice('remotes/'.length) : line;
        seen.add(normalized);
      }
      return Array.from(seen);
    } catch {
      return [];
    }
  }
}
