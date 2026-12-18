/** Counts non-overlapping occurrences of a query in a piece of text. */
export interface QueryMatcher {
  count(text: string): number;
  lines(text: string): number[];
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function uniqueSortedNumbers(values: number[]): number[] {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

/** Creates a literal or regex matcher with the requested case sensitivity. */
export function createQueryMatcher(
  query: string,
  options: { regex: boolean; ignoreCase: boolean },
): QueryMatcher {
  if (options.regex) {
    const flags = `gm${options.ignoreCase ? 'i' : ''}`;
    const compiled = new RegExp(query, flags);
    return {
      count(text: string): number {
        if (!text) return 0;
        const re = new RegExp(compiled.source, compiled.flags);
        let matches = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(text)) !== null) {
          matches += 1;
          // Skip past zero-length matches to avoid stalling on empty regex hits.
          if (match[0].length === 0) {
            re.lastIndex += 1;
          }
        }
        return matches;
      },
      lines(text: string): number[] {
        if (!text) return [];
        const re = new RegExp(compiled.source, compiled.flags);
        const out: number[] = [];
        let match: RegExpExecArray | null;
        while ((match = re.exec(text)) !== null) {
          out.push(lineNumberAt(text, match.index));
          if (match[0].length === 0) {
            re.lastIndex += 1;
          }
        }
        return uniqueSortedNumbers(out);
      },
    };
  }

  const needle = options.ignoreCase ? query.toLowerCase() : query;
  return {
    count(text: string): number {
      if (!text || !needle) return 0;
      const haystack = options.ignoreCase ? text.toLowerCase() : text;
      let matches = 0;
      let pos = 0;
      while (true) {
        const idx = haystack.indexOf(needle, pos);
        if (idx === -1) break;
        matches += 1;
        pos = idx + needle.length;
      }
      return matches;
    },
    lines(text: string): number[] {
      if (!text || !needle) return [];
      const haystack = options.ignoreCase ? text.toLowerCase() : text;
      const out: number[] = [];
      let pos = 0;
      while (true) {
        const idx = haystack.indexOf(needle, pos);
        if (idx === -1) break;
        out.push(lineNumberAt(text, idx));
        pos = idx + needle.length;
      }
      return uniqueSortedNumbers(out);
    },
  };
}
