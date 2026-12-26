// Stopping takes a while, and the person may leave the case and come back. The pending save outlives the screen.
import type { CaseFile } from '../../../common/endocare/types.ts';

const pending = new Map<string, Promise<CaseFile>>();

export const beingSaved = (caseId: string) => pending.get(caseId);

export function stopAndSave(caseId: string) {
  let saving = pending.get(caseId);
  if (saving == null) {
    saving = window.endocare.stopRecording().finally(() => pending.delete(caseId));
    pending.set(caseId, saving);
  }
  return saving;
}
