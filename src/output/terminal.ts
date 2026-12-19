import Table from 'cli-table3';
import pc from 'picocolors';
import { CommitInfo, LifecycleEvent, PickaxeReport } from '../types.js';

function formatCategoryTag(category: LifecycleEvent['category']): string {
  if (category === 'CODE') return pc.cyan('[CODE]');
  if (category === 'COMMENT') return pc.yellow('[COMMENT]');
  return pc.green('[DOC]');
}

function fileStatusSuffix(event: LifecycleEvent): string {
  if (event.fileStatus === 'created') return ' (file created)';
  if (event.fileStatus === 'deleted') return ' (file deleted)';
  return '';
}

function formatActionLabel(event: LifecycleEvent): string {
  const base = `${event.action}:`;
  const suffix = fileStatusSuffix(event);
  if (event.category === 'CODE') {
    const padded = base.padEnd(11, ' '); // aligns 'Introduced:' (11) and 'Removed:   ' (11)
    const label = suffix ? `${event.action}:${pc.dim(suffix)}` : padded;
    if (event.action === 'Introduced') return pc.green(label);
    if (event.action === 'Removed') return pc.red(label);
    return pc.blue(label);
  }
  const label = `${base}${suffix ? pc.dim(suffix) : ''}`;
  if (event.category === 'DOC') {
    if (event.action === 'Mentioned') return pc.green(label);
    if (event.action === 'Removed') return pc.red(label);
    return pc.blue(label);
  }
  if (event.action === 'Mentioned') return pc.magenta(label);
  if (event.action === 'Removed') return pc.red(label);
  return pc.blue(label);
}

function formatCommitActionLabel(event: LifecycleEvent): string {
  const suffix =
    event.fileStatus === 'created'
      ? '\n(file created)'
      : event.fileStatus === 'deleted'
        ? '\n(file deleted)'
        : '';
  const action = event.action;
  const label = suffix ? `${action}${pc.dim(suffix)}` : action;
  if (action === 'Introduced') return pc.green(label);
  if (action === 'Removed') return pc.red(label);
  if (action === 'Mentioned') return pc.magenta(label);
  return pc.blue(label);
}

function formatDeltaSuffix(event: LifecycleEvent, showAll: boolean): string {
  if (!showAll) return '';
  const sign = event.delta > 0 ? `+${event.delta}` : `${event.delta}`;
  return pc.dim(` (${sign}, count: ${event.beforeCount} -> ${event.afterCount})`);
}

function displayHash(commit: CommitInfo, fullHash: boolean): string {
  return fullHash ? commit.hash : commit.shortHash;
}

function formatLines(lines: number[]): string {
  if (lines.length <= 10) return lines.join(', ');
  const shown = lines.slice(0, 10).join(', ');
  return `${shown} ... (+${lines.length - 10} more)`;
}

function formatReleaseLine(
  commit: CommitInfo,
  includeBranches: boolean,
  indent = '         ',
): string {
  const releaseLabel = commit.release ?? 'unreleased';
  let line = `${indent}${pc.dim('Release:')} ${commit.release ? pc.bold(releaseLabel) : pc.dim(releaseLabel)}`;
  if (includeBranches) {
    const branches =
      commit.branches && commit.branches.length > 0
        ? commit.branches.join(', ')
        : 'none';
    line += ` ${pc.dim('|')} ${pc.dim('Branches:')} ${pc.cyan(branches)}`;
  }
  return line;
}

function formatEventLines(
  event: LifecycleEvent,
  includeBranches: boolean,
  showAll: boolean,
  showLineNumbers: boolean,
  fullHash: boolean,
): string[] {
  const { commit } = event;
  const tag = formatCategoryTag(event.category);
  const action = formatActionLabel(event);
  const deltaSuffix = formatDeltaSuffix(event, showAll);
  const header = `  ${tag} ${action} ${pc.yellow(displayHash(commit, fullHash))} (${commit.date}) by ${pc.bold(commit.author)} — "${commit.subject}"${deltaSuffix}`;
  const meta = formatReleaseLine(commit, includeBranches);
  const lines: string[] = [header, meta];
  if (showLineNumbers && event.lines.length > 0) {
    lines.push(`         ${pc.dim('Line #s:')} ${formatLines(event.lines)}`);
  }
  return lines;
}

function renderSummaryTable(report: PickaxeReport): string {
  const table = new Table({
    head: [
      pc.bold('Query'),
      pc.bold('Scope'),
      pc.bold('Files'),
      pc.bold('Code Events'),
      pc.bold('Comment Mentions'),
      pc.bold('Doc Mentions'),
    ],
    style: { head: [], border: ['dim'] },
  });

  const scope = report.options.allBranches
    ? 'all branches'
    : report.options.branch;

  table.push([
    report.query,
    scope,
    String(report.summary.totalFiles),
    String(report.summary.codeEvents),
    String(report.summary.commentEvents),
    String(report.summary.docEvents),
  ]);

  return table.toString();
}

/** Renders a report for terminal output, grouped by file or by commit. */
export function formatTerminalReport(report: PickaxeReport): string {
  const lines: string[] = [];

  if (report.summary.totalEvents === 0) {
    lines.push(
      pc.yellow(
        `No matching lifecycle events found for "${report.query}" in ${
          report.options.allBranches
            ? 'all branches'
            : `branch "${report.options.branch}"`
        }.`,
      ),
    );
    return lines.join('\n');
  }

  if (report.options.groupBy === 'commit') {
    const termWidth = Math.max(80, process.stdout.columns || 120);

    for (const commitGroup of report.commits) {
      const { commit, events } = commitGroup;
      const hasFileLifecycle = events.some(
        (ev) => ev.fileStatus === 'created' || ev.fileStatus === 'deleted',
      );
      const eventWidth = hasFileLifecycle ? 16 : 12;
      const borders = report.options.lineNumbers ? 6 : 5;
      const base = 10 + eventWidth + 12; // type + event + count
      const remaining = Math.max(20, termWidth - borders - base);
      const lineNumsWidth = report.options.lineNumbers
        ? Math.max(18, Math.min(44, Math.floor(remaining * 0.35)))
        : 0;
      const fileWidth = Math.max(
        10,
        report.options.lineNumbers ? remaining - lineNumsWidth : remaining,
      );
      const colWidths = report.options.lineNumbers
        ? [10, eventWidth, fileWidth, 12, lineNumsWidth]
        : [10, eventWidth, fileWidth, 12];

      lines.push(
        `${pc.bold(pc.yellow(displayHash(commit, report.options.fullHash)))} (${commit.date}) by ${pc.bold(commit.author)} — "${commit.subject}"`,
      );
      lines.push(formatReleaseLine(commit, report.options.allBranches, '  '));

      const head = [
        pc.bold('Type'),
        pc.bold('Event'),
        pc.bold('File'),
        pc.bold('Count'),
      ];
      if (report.options.lineNumbers) {
        head.push(pc.bold('Line #s'));
      }
      const table = new Table({
        head,
        colWidths,
        wordWrap: true,
        style: { head: [], border: ['dim'] },
      });

      for (const ev of events) {
        const typeStr =
          ev.category === 'CODE'
            ? pc.cyan('CODE')
            : ev.category === 'COMMENT'
              ? pc.yellow('COMMENT')
              : pc.green('DOC');
        const row = [
          typeStr,
          formatCommitActionLabel(ev),
          { content: ev.file, wordWrap: true, wrapOnWordBoundary: false },
          `${ev.beforeCount} -> ${ev.afterCount}`,
        ];
        if (report.options.lineNumbers) {
          row.push({
            content: formatLines(ev.lines),
            wordWrap: true,
            wrapOnWordBoundary: true,
          });
        }
        table.push(row);
      }

      lines.push(table.toString());
      lines.push('');
    }
  } else {
    for (const fileReport of report.files) {
      lines.push(`${pc.bold('File:')} ${pc.underline(fileReport.file)}`);
      for (const ev of fileReport.codeEvents) {
        lines.push(
          ...formatEventLines(
            ev,
            report.options.allBranches,
            report.options.all,
            report.options.lineNumbers,
            report.options.fullHash,
          ),
        );
      }
      for (const ev of fileReport.commentEvents) {
        lines.push(
          ...formatEventLines(
            ev,
            report.options.allBranches,
            report.options.all,
            report.options.lineNumbers,
            report.options.fullHash,
          ),
        );
      }
      for (const ev of fileReport.docEvents) {
        lines.push(
          ...formatEventLines(
            ev,
            report.options.allBranches,
            report.options.all,
            report.options.lineNumbers,
            report.options.fullHash,
          ),
        );
      }
      lines.push('');
    }
  }

  lines.push(renderSummaryTable(report));
  return lines.join('\n');
}
