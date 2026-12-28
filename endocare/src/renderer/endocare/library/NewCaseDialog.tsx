import type { FormEvent } from 'react';
import { useId, useRef, useState } from 'react';

import { patientSchema } from '../../../common/endocare/schemas.ts';
import type { CaseSummary, Patient, Settings } from '../../../common/endocare/types.ts';
import { Button, Dialog, Field, Input, Select } from '../ui/controls.tsx';
import { count } from '../ui/format.ts';
import { ageNow, earlierCases, recent, sameName } from './logic.ts';

type Key = 'hospitalNumber' | 'name' | 'age';
const keys: Key[] = ['hospitalNumber', 'name', 'age'];
const blank = { hospitalNumber: '', name: '', age: '', sex: '', procedure: '', doctor: '' };
type Form = typeof blank;

const toPatient = (form: Form): Patient => ({
  hospitalNumber: form.hospitalNumber.trim(),
  name: form.name.trim(),
  age: form.age.trim() === '' ? null : Number(form.age),
  sex: form.sex === '' ? null : form.sex as Patient['sex'],
});

function check(form: Form) {
  const errors: Partial<Record<Key, string>> = {};
  const result = patientSchema.safeParse(toPatient(form));
  const issues = result.error?.issues ?? [];
  for (const issue of issues) {
    const key = issue.path[0] as Key;
    errors[key] ??= key === 'age' ? 'Enter a whole number from 0 to 130, or leave it empty' : issue.message;
  }
  return errors;
}

export function NewCaseDialog({ open, settings, cases, onClose, onCreated }: {
  open: boolean, settings: Settings, cases: CaseSummary[], onClose: () => void, onCreated: (caseId: string) => void,
}) {
  const [form, setForm] = useState<Form>(blank);
  const [departmentId, setDepartmentId] = useState(() => cases[0]?.departmentId ?? '');
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** What was filled in from an earlier case, so it can be taken back if the number changes. */
  const filledRef = useRef<Partial<Form>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const formId = useId();
  const listId = useId();

  const errors = tried ? check(form) : {};
  const earlier = earlierCases(cases, form.hospitalNumber);
  const known = earlier[0]?.patient;
  const department = settings.departments.find(({ id }) => id === departmentId) ?? settings.departments[0];

  /** What the department is set up for, or without that what was typed before */
  const listed = department?.procedures?.map(({ name }) => name) ?? [];
  const procedures = [...listed, ...recent(cases, 'procedure').filter((value) => !listed.some((name) => name.toLowerCase() === value.toLowerCase()))];

  const set = (key: keyof Form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  function changeNumber(value: string) {
    const takeBack = Object.entries(filledRef.current).filter(([key, was]) => form[key as keyof Form] === was).map(([key]) => [key, '']);
    filledRef.current = {};
    setForm({ ...form, ...Object.fromEntries(takeBack) as Partial<Form>, hospitalNumber: value });
  }

  // Only once the number is complete: "H-1" on the way to "H-10482" may be somebody else.
  function fillFromEarlier() {
    const [last] = earlier;
    if (last == null) return;
    const { name, age, sex } = last.patient;
    const offered: Partial<Form> = { name, age: age == null ? '' : String(ageNow(age, last.createdAt)), sex: sex ?? '' };
    const wanted = Object.fromEntries(Object.entries(offered).filter(([key, value]) => value !== '' && form[key as keyof Form] === '')) as Partial<Form>;
    filledRef.current = { ...filledRef.current, ...wanted };
    setForm((current) => ({ ...current, ...wanted }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || department == null) return;
    setTried(true);
    setFailure(null);
    const wrong = check(form);
    const first = keys.find((key) => wrong[key] != null);
    if (first != null) {
      (formRef.current?.elements.namedItem(first) as HTMLInputElement | null)?.focus();
      return;
    }
    setSaving(true);
    try {
      const created = await window.endocare.createCase({ patient: toPatient(form), departmentId: department.id, procedure: form.procedure.trim(), doctor: form.doctor.trim() });
      onCreated(created.id);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Something went wrong.');
      setSaving(false);
    }
  }

  const text = (key: keyof Form) => ({ name: key, value: form[key], onChange: (event: { target: { value: string } }) => set(key, event.target.value) });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      locked={saving}
      title="New case"
      footer={(
        <>
          <Button kind="plain" onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit" form={formId} disabled={saving}>Create case</Button>
        </>
      )}
    >
      <form id={formId} ref={formRef} className="new-case" noValidate onSubmit={submit}>
        <Field label="Hospital number" error={errors.hospitalNumber}>
          {(props) => <Input {...props} name="hospitalNumber" maxLength={40} value={form.hospitalNumber} onChange={(event) => changeNumber(event.target.value)} onBlur={fillFromEarlier} />}
        </Field>
        {known != null && (
          <div className="earlier" role="status">
            <p className="quiet">{count(earlier.length, 'earlier case')} for {known.name}</p>
            {form.name.trim() !== '' && !sameName(form.name, known.name) && (
              <p className="warning">The name you typed is different. Please check the hospital number, so this isn’t filed under another patient.</p>
            )}
          </div>
        )}
        <Field label="Patient’s name" error={errors.name}>
          {(props) => <Input {...props} {...text('name')} maxLength={120} />}
        </Field>
        <div className="pair">
          <Field label="Age" error={errors.age}>
            {(props) => <Input {...props} {...text('age')} inputMode="numeric" maxLength={3} />}
          </Field>
          <Field label="Sex (optional)">
            {(props) => (
              <Select {...props} {...text('sex')}>
                <option value="">Not noted</option>
                <option value="F">Female</option>
                <option value="M">Male</option>
                <option value="Other">Other</option>
              </Select>
            )}
          </Field>
        </div>
        {settings.departments.length > 1 && (
          <Field label="Department">
            {(props) => (
              <Select {...props} value={department?.id} onChange={(event) => setDepartmentId(event.target.value)}>
                {settings.departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </Select>
            )}
          </Field>
        )}
        <Field label="Procedure">
          {(props) => <Input {...props} {...text('procedure')} maxLength={200} list={`${listId}-procedures`} />}
        </Field>
        <Field label="Doctor">
          {(props) => <Input {...props} {...text('doctor')} maxLength={120} list={`${listId}-doctors`} />}
        </Field>
        <datalist id={`${listId}-procedures`}>{procedures.map((value) => <option key={value} value={value} />)}</datalist>
        <datalist id={`${listId}-doctors`}>{recent(cases, 'doctor').map((value) => <option key={value} value={value} />)}</datalist>
        {failure != null && <p className="form-failure" role="alert">{failure}</p>}
      </form>
    </Dialog>
  );
}
