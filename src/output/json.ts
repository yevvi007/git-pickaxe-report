import {
  JsonCommitEvent,
  JsonCommitReport,
  JsonFileEvent,
  JsonFileReport,
  JsonPickaxeReport,
  PickaxeReport,
} from '../types.js';

function omitFile(event: PickaxeReport['files'][number]['codeEvents'][number]): JsonFileEvent {
  const { file: _file, ...rest } = event;
  return rest;
}

function omitCommit(event: PickaxeReport['commits'][number]['events'][number]): JsonCommitEvent {
  const { commit: _commit, ...rest } = event;
  return rest;
}

/** Serializes a report as indented JSON for scripting. */
export function formatJsonReport(report: PickaxeReport): string {
  const base = {
    query: report.query,
    options: report.options,
    summary: report.summary,
  };

  let payload: JsonPickaxeReport;
  if (report.options.groupBy === 'file') {
    const files: JsonFileReport[] = report.files.map((fileReport) => ({
      file: fileReport.file,
      codeEvents: fileReport.codeEvents.map(omitFile),
      commentEvents: fileReport.commentEvents.map(omitFile),
      docEvents: fileReport.docEvents.map(omitFile),
    }));
    payload = { ...base, files };
  } else {
    const commits: JsonCommitReport[] = report.commits.map((commitReport) => ({
      commit: commitReport.commit,
      events: commitReport.events.map(omitCommit),
    }));
    payload = { ...base, commits };
  }

  return JSON.stringify(payload, null, 2);
}
