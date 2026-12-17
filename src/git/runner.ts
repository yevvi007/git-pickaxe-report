import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MAX_BUFFER = 64 * 1024 * 1024; // 64 MB

/** Raised when a git command fails or git is unavailable. */
export class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GitError';
  }
}

/** Runs a git command and returns its stdout as text. */
export async function execGit(args: string[], cwd?: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8',
    });
    return stdout;
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string; code?: string };
    if (e.code === 'ENOENT') {
      throw new GitError('git executable not found in PATH.');
    }
    const detail = e.stderr?.trim() || e.message || 'Unknown git error';
    throw new GitError(detail);
  }
}

/** Runs a git command and returns raw stdout, preserving binary content. */
export async function execGitBuffer(args: string[], cwd?: string): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: MAX_BUFFER,
      encoding: 'buffer',
    });
    return stdout;
  } catch (err: unknown) {
    const e = err as { stderr?: Buffer | string; message?: string; code?: string };
    if (e.code === 'ENOENT') {
      throw new GitError('git executable not found in PATH.');
    }
    const stderrText = Buffer.isBuffer(e.stderr)
      ? e.stderr.toString('utf8').trim()
      : e.stderr?.trim();
    throw new GitError(stderrText || e.message || 'Unknown git error');
  }
}

/** Verifies the working directory is inside a Git work tree. */
export async function assertGitRepo(cwd?: string): Promise<string> {
  try {
    const root = await execGit(['rev-parse', '--show-toplevel'], cwd);
    return root.trim();
  } catch {
    throw new GitError('Not inside a Git repository. Run this command from within a Git working tree.');
  }
}

/** Reports whether HEAD resolves to a commit. */
export async function hasCommits(cwd?: string): Promise<boolean> {
  try {
    await execGit(['rev-parse', '--verify', '--quiet', 'HEAD'], cwd);
    return true;
  } catch {
    return false;
  }
}

/** Verifies a branch or ref resolves to a commit. */
export async function assertRefExists(ref: string, cwd?: string): Promise<void> {
  try {
    await execGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd);
  } catch {
    throw new GitError(`Branch or ref "${ref}" does not exist.`);
  }
}

/** Returns the current branch's short name, or `HEAD` when detached. */
export async function getCurrentBranchLabel(cwd?: string): Promise<string> {
  try {
    const out = await execGit(['symbolic-ref', '--short', 'HEAD'], cwd);
    return out.trim() || 'HEAD';
  } catch {
    return 'HEAD';
  }
}
