/**
 * State-machine lexer that classifies source text as code or comments.
 *
 * Tracks quoted strings, template literals and their `${...}` interpolations,
 * line/block comments, regex literals, and language-dependent `#` comments so
 * occurrence counts can be computed over code and comments separately.
 */

import path from 'node:path';

/**
 * A file snapshot split into its code text and its comment text.
 * Line structure is preserved so each half can be counted independently.
 */
export interface ClassifiedContent {
  codeText: string;
  commentText: string;
}

type LexState =
  | 'CODE'
  | 'SINGLE_QUOTE'
  | 'DOUBLE_QUOTE'
  | 'TEMPLATE'
  | 'BLOCK_COMMENT'
  | 'HTML_COMMENT';

/** How `#` is interpreted for a given file type. */
type HashMode = 'always' | 'shebang-only' | 'heuristic';

const HASH_ALWAYS_EXTS = new Set([
  '.py', '.pyi', '.sh', '.bash', '.zsh', '.fish', '.rb', '.pl', '.pm', '.r',
  '.yml', '.yaml', '.toml', '.ini', '.conf', '.cfg', '.mk', '.tf', '.hcl',
  '.ps1', '.env', '.php', '.dockerfile',
]);

const HASH_ALWAYS_BASENAMES = new Set([
  'dockerfile', 'makefile', 'gnumakefile', '.gitignore', '.gitattributes',
  '.npmrc', '.env',
]);

const SHEBANG_ONLY_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.java',
  '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.cs', '.go', '.rs', '.swift',
  '.kt', '.kts', '.scala', '.css', '.scss', '.less', '.sql', '.json',
  '.jsonc', '.html', '.xml',
]);

const REGEX_LITERAL_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
]);

const HTML_COMMENT_EXTS = new Set(['.html', '.htm', '.xml', '.svg', '.xhtml']);

const REGEX_PRECEDING_CHARS = new Set([
  '(', '[', '{', '}', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-',
  '*', '%', '^', '~', '<', '>',
]);

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete',
  'await', 'yield', 'else', 'do',
]);

/**
 * Resolves the `#` policy from the file name/extension; unknown types fall
 * back to the whitespace-based heuristic.
 */
function getHashMode(filePath?: string): HashMode {
  if (!filePath) return 'heuristic';
  const base = path.basename(filePath).toLowerCase();
  if (HASH_ALWAYS_BASENAMES.has(base)) return 'always';
  const ext = path.extname(base);
  if (HASH_ALWAYS_EXTS.has(ext)) return 'always';
  if (SHEBANG_ONLY_EXTS.has(ext)) return 'shebang-only';
  return 'heuristic';
}

function supportsRegexLiteral(filePath?: string): boolean {
  if (!filePath) return true;
  const ext = path.extname(filePath).toLowerCase();
  return REGEX_LITERAL_EXTS.has(ext);
}

function supportsHtmlComments(filePath?: string): boolean {
  if (!filePath) return false;
  const ext = path.extname(filePath).toLowerCase();
  return HTML_COMMENT_EXTS.has(ext);
}

/** Detects a line-continuation backslash (an odd number of trailing `\`). */
function endsWithUnescapedBackslash(line: string): boolean {
  let count = 0;
  for (let i = line.length - 1; i >= 0 && line[i] === '\\'; i--) {
    count++;
  }
  return count % 2 === 1;
}

/** Heuristic: whether a `/` can begin a regex after this token. */
function canStartRegexLiteral(
  lastNonWsChar: string | null,
  lastWord: string,
): boolean {
  if (lastNonWsChar === null) return true;
  if (REGEX_PRECEDING_CHARS.has(lastNonWsChar)) return true;
  if (REGEX_PRECEDING_KEYWORDS.has(lastWord)) return true;
  return false;
}

/**
 * Splits source text into code and comment text with a line-by-line state
 * machine. `filePath` selects the `#` policy and enables regex-literal parsing
 * in JavaScript/TypeScript-like files.
 */
export function splitCodeAndComments(
  content: string,
  filePath?: string,
): ClassifiedContent {
  const hashMode = getHashMode(filePath);
  const allowRegexLiterals = supportsRegexLiteral(filePath);
  const allowHtmlComments = supportsHtmlComments(filePath);
  const lines = content.split(/\r?\n/);

  const codeLines: string[] = [];
  const commentLines: string[] = [];

  let state: LexState = 'CODE';
  const templateBraceStack: number[] = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    let codeOut = '';
    let commentOut = '';
    let lastNonWsChar: string | null = null;
    let currentWord = '';
    let lastWord = '';

    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      const next = i + 1 < line.length ? line[i + 1] : '';

      if (state === 'BLOCK_COMMENT') {
        if (ch === '*' && next === '/') {
          commentOut += '*/';
          i += 2;
          state = 'CODE';
          // Separate code on either side of the comment so tokens do not merge.
          if (codeOut.length > 0 && !/\s$/.test(codeOut)) {
            codeOut += ' ';
          }
          continue;
        }
        commentOut += ch;
        i += 1;
        continue;
      }

      if (state === 'HTML_COMMENT') {
        if (ch === '-' && next === '-' && line[i + 2] === '>') {
          commentOut += '-->';
          i += 3;
          state = 'CODE';
          if (codeOut.length > 0 && !/\s$/.test(codeOut)) {
            codeOut += ' ';
          }
          continue;
        }
        commentOut += ch;
        i += 1;
        continue;
      }

      // String literals are opaque: consume escape pairs as a unit so an
      // escaped quote cannot prematurely end the string.
      if (state === 'SINGLE_QUOTE') {
        codeOut += ch;
        if (ch === '\\' && i + 1 < line.length) {
          codeOut += line[i + 1];
          i += 2;
          continue;
        }
        if (ch === "'") {
          state = 'CODE';
          lastNonWsChar = "'";
          lastWord = '';
          currentWord = '';
        }
        i += 1;
        continue;
      }

      if (state === 'DOUBLE_QUOTE') {
        codeOut += ch;
        if (ch === '\\' && i + 1 < line.length) {
          codeOut += line[i + 1];
          i += 2;
          continue;
        }
        if (ch === '"') {
          state = 'CODE';
          lastNonWsChar = '"';
          lastWord = '';
          currentWord = '';
        }
        i += 1;
        continue;
      }

      if (state === 'TEMPLATE') {
        if (ch === '\\' && i + 1 < line.length) {
          codeOut += ch + line[i + 1];
          i += 2;
          continue;
        }
        if (ch === '$' && next === '{') {
          // An interpolation temporarily resumes CODE until its matching `}`.
          codeOut += '${';
          templateBraceStack.push(0);
          state = 'CODE';
          lastNonWsChar = '{';
          lastWord = '';
          currentWord = '';
          i += 2;
          continue;
        }
        codeOut += ch;
        if (ch === '`') {
          state = 'CODE';
          lastNonWsChar = '`';
          lastWord = '';
          currentWord = '';
        }
        i += 1;
        continue;
      }
      // state === 'CODE'
      if (allowHtmlComments && ch === '<' && next === '!' && line.slice(i, i + 4) === '<!--') {
        commentOut += '<!--';
        state = 'HTML_COMMENT';
        i += 4;
        continue;
      }

      // A line comment consumes the rest of this physical line.
      if (ch === '/' && next === '/') {
        commentOut += line.slice(i);
        break;
      }

      if (ch === '/' && next === '*') {
        // Block-comment state persists across lines until `*/` is seen.
        commentOut += '/*';
        state = 'BLOCK_COMMENT';
        i += 2;
        continue;
      }

      if (ch === '#') {
        // Only a shebang, a hash-comment language, or (in heuristic mode) a
        // `#` at line start / after whitespace counts as a comment; this keeps
        // identifiers and color literals such as `#fff` in code.
        const isShebang = lineIdx === 0 && i === 0 && next === '!';
        const isHashComment =
          isShebang ||
          hashMode === 'always' ||
          (hashMode === 'heuristic' && (i === 0 || /\s/.test(line[i - 1])));

        if (isHashComment) {
          commentOut += line.slice(i);
          break;
        }
      }

      if (ch === '"') {
        codeOut += ch;
        state = 'DOUBLE_QUOTE';
        i += 1;
        continue;
      }

      if (ch === "'") {
        codeOut += ch;
        state = 'SINGLE_QUOTE';
        i += 1;
        continue;
      }

      if (ch === '`') {
        codeOut += ch;
        state = 'TEMPLATE';
        i += 1;
        continue;
      }

      // In JS/TS-like files a `/` can open a regex only where an expression
      // may start; otherwise it is division and stays in code.
      if (
        ch === '/' &&
        allowRegexLiterals &&
        canStartRegexLiteral(lastNonWsChar, lastWord)
      ) {
        let j = i + 1;
        let inCharClass = false;
        let closed = false;
        while (j < line.length) {
          const rc = line[j];
          if (rc === '\\' && j + 1 < line.length) {
            j += 2;
            continue;
          }
          // A `/` inside `[...]` is a literal character, not the closing slash.
          if (rc === '[' && !inCharClass) {
            inCharClass = true;
          } else if (rc === ']' && inCharClass) {
            inCharClass = false;
          } else if (rc === '/' && !inCharClass) {
            closed = true;
            j += 1;
            break;
          }
          j += 1;
        }
        if (closed) {
          // Include trailing regex flags in the literal emitted as code.
          while (j < line.length && /[a-z]/i.test(line[j])) {
            j += 1;
          }
          codeOut += line.slice(i, j);
          lastNonWsChar = '/';
          lastWord = '';
          currentWord = '';
          i = j;
          continue;
        }
      }

      // Inside `${...}`, a `}` at depth zero closes the interpolation and
      // returns the lexer to TEMPLATE.
      if (templateBraceStack.length > 0) {
        if (ch === '{') {
          templateBraceStack[templateBraceStack.length - 1] += 1;
        } else if (ch === '}') {
          const top = templateBraceStack[templateBraceStack.length - 1];
          if (top === 0) {
            templateBraceStack.pop();
            codeOut += ch;
            state = 'TEMPLATE';
            i += 1;
            continue;
          }
          templateBraceStack[templateBraceStack.length - 1] -= 1;
        }
      }

      codeOut += ch;
      if (/[a-zA-Z0-9_$]/.test(ch)) {
        currentWord += ch;
        lastWord = currentWord;
      } else {
        currentWord = '';
        if (!/\s/.test(ch)) {
          lastNonWsChar = ch;
          lastWord = '';
        }
      }
      i += 1;
    }

    // Plain strings end at the line boundary unless continued with a trailing
    // backslash; template and block-comment states deliberately carry over.
    if (
      (state === 'SINGLE_QUOTE' || state === 'DOUBLE_QUOTE') &&
      !endsWithUnescapedBackslash(line)
    ) {
      state = 'CODE';
    }

    codeLines.push(codeOut);
    commentLines.push(commentOut);
  }

  return {
    codeText: codeLines.join('\n'),
    commentText: commentLines.join('\n'),
  };
}
