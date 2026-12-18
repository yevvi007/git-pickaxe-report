/**
 * Git pickaxe layer: discovers commits where `git log -S` reports a change in
 * the query's occurrence count, parses the NUL-delimited log output, and reads
 * file snapshots at arbitrary refs for before/after analysis.
 */

import path from 'node:path';
import { CandidateCommit, CliOptions, FileChange } from '../types.js';
import { execGitBuffer } from './runner.js';

const BINARY_EXTENSIONS = new Set([
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.7z',
  '.jar',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.mp4',
  '.mp3',
  '.woff',
  '.woff2',
  '.ttf',
  '.sqlite',
  '.db',
  '.bin',
]);

function isKnownBinaryFile(filePath: string): boolean {
  return BINARY_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function decodeUtf16Le(buf: Buffer): string {
  // Node's utf16le decoder tolerates an omitted/extra final byte.
  return buf.subarray(2).toString('utf16le');
}

const COMMIT_MARKER = '__GPR_COMMIT__';
const FILES_MARKER = '__GPR_FILES__';

/** Enables git's `:(glob)` magic when the path pattern has wildcard characters. */
function buildPathspec(pathPattern: string): string {
  const hasGlobChars = /[*?[\]]/.test(pathPattern);
  return hasGlobChars ? `:(glob)${pathPattern}` : pathPattern;
}

/**
 * Runs `git log -S` over the selected branch scope and returns the candidate
 * commits with their changed files, oldest first.
 */
export async function findCandidateCommits(
  query: string,
  options: CliOptions,
): Promise<CandidateCommit[]> {
  // Markers and NUL-delimited fields keep output unambiguous even when
  // subjects or paths contain punctuation, spaces, or newlines.
  const args: string[] = [
    'log',
    '--reverse', // oldest first, so lifecycle transitions are seen in order
    '--no-abbrev-commit',
    `--format=${COMMIT_MARKER}%x00%H%x00%h%x00%an%x00%cs%x00%s%x00${FILES_MARKER}`,
    '--name-status',
    '-z',
  ];

  // Scope: every ref, one explicit branch, or HEAD by default.
  if (options.allBranches) {
    args.push('--all');
  } else {
    args.push(options.branch || 'HEAD');
  }

  // The pickaxe selects commits where the number of query hits changed.
  args.push(`-S${query}`);

  if (options.regex) {
    args.push('--pickaxe-regex'); // treat the query as a regex, not a literal
  }

  if (options.ignoreCase) {
    args.push('-i');
  }

  if (options.path) {
    // `--` ends the revision list; glob magic handles wildcard patterns.
    args.push('--', buildPathspec(options.path));
  }

  const rawBuf = await execGitBuffer(args, options.cwd);
  const raw = rawBuf.toString('utf8');
  if (!raw.trim()) {
    return [];
  }

  return parseGitLogOutput(raw);
}

/** Parses the marker/NUL-delimited `git log` output into candidate commits. */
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

        // R/C tokens carry old and new paths; other statuses carry one path.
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

/** A file snapshot at a ref: missing, binary, or readable UTF-8 text. */
export interface FileBlobResult {
  exists: boolean;
  isBinary: boolean;
  content: string;
}

/**
 * Reads `<ref>:<filePath>` with `git show`; missing files and binaries are
 * returned without content so callers can skip them.
 */
export async function getFileContentAtRef(
  ref: string,
  filePath: string,
  cwd?: string,
): Promise<FileBlobResult> {
  try {
    const buf = await execGitBuffer(['show', `${ref}:${filePath}`], cwd);
    if (isKnownBinaryFile(filePath)) {
      return { exists: true, isBinary: true, content: '' };
    }
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      return { exists: true, isBinary: false, content: decodeUtf16Le(buf) };
    }
    // Match Git's buffer_is_binary() heuristic: NUL in the first 8000 bytes.
    const sample = buf.subarray(0, Math.min(buf.length, 8000));
    if (sample.includes(0)) {
      return { exists: true, isBinary: true, content: '' };
    }
    return { exists: true, isBinary: false, content: buf.toString('utf8') };
  } catch {
    return { exists: false, isBinary: false, content: '' };
  }
}
