import { PickaxeReport } from '../types.js';

export function formatJsonReport(report: PickaxeReport): string {
  return JSON.stringify(report, null, 2);
}
