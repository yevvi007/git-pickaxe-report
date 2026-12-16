import { CandidateCommit, CliOptions, FileChange } from '../types.js';
import { execGitBuffer } from './runner.js';

const COMMIT_MARKER = '__GPR_COMMIT__';
const FILES_MARKER = '__GPR_FILES__';

function buildPathspec(pathPattern: string): string {
  const hasGlobChars = /[*?[\]]/.test(pathPattern);
  return hasGlobChars ? `:(glob)${pathPattern}` : pathPattern;
}

export async function findCandidateCommits(
  query: string,
  options: CliOptions,
): Promise<CandidateCommit[]> {
  const args: string[] = [
    'log',
    '--reverse',
    '--no-abbrev-commit',
    `--format=${COMMIT_MARKER}%x00%H%x00%h%x00%an%x00%cs%x00%s%x00${FILES_MARKER}`,
    '--name-status',
    '-z',
  ];

  if (options.allBranches) {
    args.push('--all');
  } else {
    args.push(options.branch || 'HEAD');
  }

  args.push(`-S${query}`);

  if (options.regex) {
    args.push('--pickaxe-regex');
  }

  if (options.ignoreCase) {
    args.push('-i');
  }

  if (options.path) {
    args.push('--', buildPathspec(options.path));
  }

  const rawBuf = await execGitBuffer(args, options.cwd);
  const raw = rawBuf.toString('utf8');
  if (!raw.trim()) {
    return [];
  }

  return parseGitLogOutput(raw);
}

export function parseGitLogOutput(raw: string): CandidateCommit[] {
  const commits: CandidateCommit[] = [];
  const chunks = raw.split(`${COMMIT_MARKER}\0`);

  for (const chunk of chunks) {
    if (!chunk) continue;

    const filesMarkerIdx = chunk.indexOf(`${FILES_MARKER}`);
    if (filesMarkerIdx === -1) continue;

    const headerPart = chunk.slice(0, filesMarkerIdx);
    const headerFields = headerPart.split('\0');
    // headerFields: [hash, shortHash, author, date, subject, '']
    if (headerFields.length < 5) continue;

    const hash = headerFields[0].trim();
    const shortHash = headerFields[1].trim();
    const author = headerFields[2];
    const date = headerFields[3].trim();
    const subject = headerFields[4];

    if (!hash) continue;

    let filesPart = chunk.slice(filesMarkerIdx + FILES_MARKER.length);
    // Strip leading/trailing NULs or newlines emitted between --format and --name-status
    filesPart = filesPart.replace(/^[\0\r\n]+/, '').replace(/[\0\r\n]+$/, '');

    const files: FileChange[] = [];
    if (filesPart.length > 0) {
      const tokens = filesPart.split('\0').filter((t) => t.length > 0);
      let i = 0;
      while (i < tokens.length) {
        const statusToken = tokens[i];
        const statusCode = statusToken[0] as FileChange['status'];

        if (statusCode === 'R' || statusCode === 'C') {
          const oldPath = tokens[i + 1];
          const newPath = tokens[i + 2];
          if (oldPath !== undefined && newPath !== undefined) {
            files.push({
              status: statusCode,
              oldPath,
              path: newPath,
            });
          }
          i += 3;
        } else if (/^[AMDTUX]/.test(statusToken)) {
          const filePath = tokens[i + 1];
          if (filePath !== undefined) {
            files.push({
              status: statusCode,
              oldPath: filePath,
              path: filePath,
            });
          }
          i += 2;
        } else {
          i += 1;
        }
      }
    }

    commits.push({
      hash,
      shortHash,
      author,
      date,
      subject,
      files,
    });
  }

  return commits;
}

export interface FileBlobResult {
  exists: boolean;
  isBinary: boolean;
  content: string;
}

export async function getFileContentAtRef(
  ref: string,
  filePath: string,
  cwd?: string,
): Promise<FileBlobResult> {
  try {
    const buf = await execGitBuffer(['show', `${ref}:${filePath}`], cwd);
    // Treat files containing NUL bytes in the first 8KB (or anywhere) as binary
    const sample = buf.subarray(0, Math.min(buf.length, 8192));
    if (sample.includes(0)) {
      return { exists: true, isBinary: true, content: '' };
    }
    return { exists: true, isBinary: false, content: buf.toString('utf8') };
  } catch {
    return { exists: false, isBinary: false, content: '' };
  }
}
