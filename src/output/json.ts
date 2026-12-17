import { PickaxeReport } from '../types.js';

/** Serializes a report as indented JSON for scripting. */
export function formatJsonReport(report: PickaxeReport): string {
  return JSON.stringify(report, null, 2);
}
