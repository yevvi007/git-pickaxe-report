# git-pickaxe-report

A TypeScript CLI developer tool that generates a structured **lifecycle report** for any symbol, identifier, string, or regular expression across a Git repository—showing when it was **first introduced** and (if applicable) **removed** per file, while distinguishing **actual code**, **comments**, and **documentation** (including multi-line `/* ... */` and `/** ... */` block comments).

## Features

- **Code vs. Comment vs. Doc Classification**: Inspects full file snapshots (`<hash>:<file>` and `<hash>^:<file>`). Source files (including `.xml`/`.html` markup) are lexed with a state machine tracking `"..."`, `'...'`, `` `...` ``, `//`, `#`, `<!-- ... -->`, and `/* ... */` / `/** ... */` block comments—so block comments never leak into code counts.
- **Release Tag Detection**: Resolves the earliest Git tag containing each reported commit (`git tag --contains <hash> --sort=creatordate`).
- **Branch Scoping**: Defaults to the current branch (`HEAD`), or target a specific `--branch`, or scan `--all-branches` (appending `Branches:` next to `Release:` only when `--all-branches` is passed).
- **Flexible Query & Output**: Exact string or `--regex`, `-i` case-insensitive matching, `--path` glob filtering, `--code-only` (hides `COMMENT`/`DOC`), `--all` intermediate commits, `--group-by commit | file`, `--line-numbers`, `--full-hash`, and `--json`.
- **File Lifecycle Annotations**: Marks whole-file create/delete events as `(file created)` / `(file deleted)` in terminal output and includes `fileStatus` (`created`/`deleted`/`modified`) in `--json`.
- **Documentation & Binary Handling**: Classifies Markdown/text docs (`.md`, `.mdx`, `.rst`, `.txt`, `.adoc`, `README`, `CHANGELOG`, `LICENSE`, etc.) as `DOC`, decodes UTF-16 LE files, and skips binary files cleanly (via extension blocklist and Git's 8,000-byte NUL heuristic).

## Installation

### Global / Local Development (`npm link`)

```bash
npm install
npm run build
npm link
```

Once linked or installed globally (`npm install -g git-pickaxe-report`), Git automatically recognizes it as a subcommand too:

```bash
git-pickaxe-report "calculateTax"
git pickaxe-report "calculateTax"
```

### Run via `npx`

```bash
npx git-pickaxe-report "calculateTax"
```

## CLI Options

```text
git-pickaxe-report <query> [options]
```

| Option | Description |
| --- | --- |
| `-b, --branch <name>` | Search a specific branch (defaults to `HEAD`) |
| `--all-branches` | Search all local & remote branches and show containing `Branches:` |
| `-i, --ignore-case` | Case-insensitive matching in both `git log` and content classification |
| `-r, --regex` | Treat `<query>` as a regex (`git log -S "<query>" --pickaxe-regex`) |
| `-p, --path <glob>` | Restrict search to matching files/globs (e.g., `"src/**/*.ts"`) |
| `--code-only` | Hide comment/doc matches and show only `[CODE]` lifecycle events |
| `--all` | Show all intermediate commits where occurrence count changed |
| `--group-by <mode>` | Group output by `commit` (default) or `file` |
| `--line-numbers` | Show 1-based line numbers for matched occurrences (default `false`; terminal caps at 10, JSON always includes full `lines`) |
| `--full-hash` | Show full 40-character commit hashes (default `false`; JSON always includes both `hash` and `shortHash`) |
| `--max-commits <n>` | Analyze at most `n` most recent matching commits (default `100`; `0` means unlimited) |
| `--json` | Emit structured JSON for scripting (includes `DOC` events/counts and `lines`) |

## Usage Examples

```bash
# Basic lifecycle report on the current branch (grouped by commit by default)
git-pickaxe-report "calculateTax"

# Search a specific release branch
git-pickaxe-report "calculateTax" --branch release/1.0

# Search across all branches (displays containing Branches: list)
git-pickaxe-report "calculateTax" --all-branches

# Case-insensitive search restricted to TypeScript files, ignoring comments
git-pickaxe-report "calculatetax" -i --path "src/**/*.ts" --code-only

# Regex search grouped by file with line numbers and full hashes
git-pickaxe-report "async\s+fetchUser" --regex --group-by file --line-numbers --full-hash

# Structured JSON output
git-pickaxe-report "calculateTax" --json
```

## Example Terminal Output

```text
998877a (2025-02-01) by Jane Doe — "docs: plan billing module"
  Release: v0.9.0
┌─────────┬───────────┬────────────────────┬────────┐
│ Type    │ Event     │ File               │ Count  │
├─────────┼───────────┼────────────────────┼────────┤
│ COMMENT │ Mentioned │ src/billing/tax.ts │ 0 -> 1 │
└─────────┴───────────┴────────────────────┴────────┘

a1b2c3d (2025-03-10) by Jane Doe — "feat: add tax calculator"
  Release: v1.0.0
┌──────┬────────────┬────────────────────┬────────┐
│ Type │ Event      │ File               │ Count  │
├──────┼────────────┼────────────────────┼────────┤
│ CODE │ Introduced │ src/billing/tax.ts │ 0 -> 1 │
├──────┼────────────┼────────────────────┼────────┤
│ DOC  │ Mentioned  │ README.md          │ 0 -> 1 │
└──────┴────────────┴────────────────────┴────────┘

f9e8d7c (2025-08-22) by Alex Kim — "refactor: move tax to external service"
  Release: v2.0.0
┌──────┬─────────┬────────────────────┬────────┐
│ Type │ Event   │ File               │ Count  │
├──────┼─────────┼────────────────────┼────────┤
│ CODE │ Removed │ src/billing/tax.ts │ 1 -> 0 │
└──────┴─────────┴────────────────────┴────────┘

┌──────────────┬───────┬───────┬─────────────┬──────────────────┬──────────────┐
│ Query        │ Scope │ Files │ Code Events │ Comment Mentions │ Doc Mentions │
├──────────────┼───────┼───────┼─────────────┼──────────────────┼──────────────┤
│ calculateTax │ main  │ 2     │ 2           │ 1                │ 1            │
└──────────────┴───────┴───────┴─────────────┴──────────────────┴──────────────┘
```

Pass `--group-by file` for per-file lifecycle sections. Pass `--line-numbers` to show a `Line #s` column/label (capped at 10 values in terminal output). Pass `--full-hash` to display 40-character hashes.

When `--all-branches` is passed, `| Branches: main, release/1.0` is appended next to `Release:`.

Binary files (known binary extensions, or blobs with a NUL byte in the first 8,000 bytes) are skipped cleanly and do not produce events. UTF-16 LE BOM text files are decoded and scanned.

## Development & Testing

```bash
npm run typecheck
npm run build
npm test
```
