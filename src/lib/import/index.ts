import { decodeFile, readExport } from './read';
import { fromAd } from './fromAd';
import { fromEntra } from './fromEntra';
import type { ExportFile, ImportResult } from './types';

export { ImportError } from './types';
export type { ExportFile, ImportReport, ImportResult } from './types';

/** Bytes of an export file -> checked data. Throws ImportError with a readable message. */
export function openExport(buffer: ArrayBuffer): ExportFile {
  return readExport(decodeFile(buffer));
}
/** Checked data -> design text plus a report of what did not fit. */
export function convertExport(file: ExportFile, anonymize: boolean): ImportResult {
  return file.source === 'ad' ? fromAd(file, anonymize) : fromEntra(file, anonymize);
}
