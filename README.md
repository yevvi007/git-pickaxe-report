# git-pickaxe-report

A TypeScript CLI developer tool that generates a structured **lifecycle report** for any symbol, identifier, string, or regular expression across a Git repository—showing when it was **first introduced** and (if applicable) **removed** per file, while accurately distinguishing **actual code** from **comments** (including multi-line `/* ... */` and `/** ... */` block comments).

## Features

- **Code vs. Comment Classification (Multi-line Safe)**: Inspects full file snapshots (`<hash>:<file>` and `<hash>^:<file>`) with a state-machine lexer tracking `"..."`, `'...'`, `` `...` ``, `//`, `#`, and `/* ... */` / `/** ... */` comments—so block comments never leak into code counts.
- **Release Tag Detection**: Resolves the earliest Git tag containing each reported commit (`git tag --contains <hash> --sort=creatordate`).
- **Branch Scoping**: Defaults to the current branch (`HEAD`), or target a specific `--branch`, or scan `--all-branches` (appending `Branches:` next to `Release:` only when `--all-branches` is passed).
- **Flexible Query & Output**: Exact string or `--regex`, `-i` case-insensitive matching, `--path` glob filtering, `--code-only`, `--all` intermediate commits, `--group-by file | commit`, and `--json`.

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
| `-i, --ignore-case` | Case-insensitive matching in both `git log` and code/comment classifier |
| `-r, --regex` | Treat `<query>` as a regex (`git log -S "<query>" --pickaxe-regex`) |
| `-p, --path <glob>` | Restrict search to matching files/globs (e.g., `"src/**/*.ts"`) |
| `--code-only` | Hide comment-only mentions and show only `[CODE]` lifecycle events |
| `--all` | Show all intermediate commits where occurrence count changed |
| `--group-by <mode>` | Group output by `file` (default) or `commit` |
| `--json` | Emit structured JSON for scripting |

## Usage Examples

```bash
# Basic lifecycle report on the current branch
git-pickaxe-report "calculateTax"

# Search a specific release branch
git-pickaxe-report "calculateTax" --branch release/1.0

# Search across all branches (displays containing Branches: list)
git-pickaxe-report "calculateTax" --all-branches

# Case-insensitive search restricted to TypeScript files, ignoring comments
git-pickaxe-report "calculatetax" -i --path "src/**/*.ts" --code-only

# Regex search grouped by commit
git-pickaxe-report "async\s+fetchUser" --regex --group-by commit

# Structured JSON output
git-pickaxe-report "calculateTax" --json
```

## Example Terminal Output

```text
File: src/billing/tax.ts
  [CODE] Introduced: a1b2c3d (2025-03-10) by Jane Doe — "feat: add tax calculator"
         Release: v1.0.0
  [CODE] Removed:    f9e8d7c (2025-08-22) by Alex Kim — "refactor: move tax to external service"
         Release: v2.0.0
  [COMMENT] Mentioned: 998877a (2025-02-01) by Jane Doe — "docs: plan billing module"
         Release: v0.9.0
```

When `--all-branches` is passed, `| Branches: main, release/1.0` is appended next to `Release:`.

## Development & Testing

```bash
npm run typecheck
npm run build
npm test
```
