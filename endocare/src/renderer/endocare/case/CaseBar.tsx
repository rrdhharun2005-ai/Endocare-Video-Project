import { LuArrowLeft } from 'react-icons/lu';

import type { CaseFile } from '../../../common/endocare/types.ts';
import { IconButton } from '../ui/controls.tsx';
import { ageAndSex } from '../ui/format.ts';

export function CaseBar({ file, onBack }: { file: CaseFile, onBack: () => void }) {
  const { patient, procedure } = file;
  const person = ageAndSex(patient);
  return (
    <header className="case-bar">
      <IconButton label="Back to cases" icon={LuArrowLeft} onClick={onBack} />
      <h2 className="truncate" title={patient.name}>{patient.name}</h2>
      <span className="quiet case-fixed">{patient.hospitalNumber}</span>
      {person !== '' && <span className="quiet case-fixed">{person}</span>}
      {procedure !== '' && <span className="quiet truncate">{procedure}</span>}
    </header>
  );
}
