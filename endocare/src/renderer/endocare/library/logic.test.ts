import { describe, expect, it } from 'vitest';

import type { CaseSummary, TrashEntry } from '../../../common/endocare/types.ts';
import { actionWords, ageNow, byDay, departmentChoices, deviceLabel, earlierCases, filterCases, groupTrash, move, recent, sameName } from './logic.ts';

const summary = (over: Partial<CaseSummary> = {}): CaseSummary => ({
  id: 'c1',
  patient: { hospitalNumber: 'H-10482', name: 'Asha Rao', age: 54, sex: 'F' },
  departmentId: 'd1',
  departmentName: 'Endoscopy',
  procedure: 'Colonoscopy',
  doctor: 'Dr Mehta',
  createdAt: new Date().toISOString(),
  duration: 90,
  trackCount: 4,
  stillCount: 0,
  trashCount: 0,
  posterTrackId: null,
  ...over,
});

describe('finding cases', () => {
  const cases = [summary(), summary({ id: 'c2', departmentId: 'd2', patient: { hospitalNumber: 'H-2', name: 'Zoë Fernandes', age: null, sex: null }, procedure: 'ERCP', doctor: 'Dr Iyer' })];

  it('matches every word across name, number, procedure and doctor, ignoring accents', () => {
    expect(filterCases(cases, 'zoe iyer', '').map(({ id }) => id)).toStrictEqual(['c2']);
    expect(filterCases(cases, '10482', '').map(({ id }) => id)).toStrictEqual(['c1']);
    expect(filterCases(cases, 'asha ercp', '')).toStrictEqual([]);
    expect(filterCases(cases, '  ', 'd2').map(({ id }) => id)).toStrictEqual(['c2']);
  });

  it('keeps a removed department in the filter', () => {
    expect(departmentChoices([{ id: 'd1', name: 'Endoscopy' }], cases)).toStrictEqual([{ id: 'd1', name: 'Endoscopy' }, { id: 'd2', name: 'Endoscopy' }]);
  });

  it('groups by day', () => {
    const groups = byDay([summary(), summary({ id: 'c2' }), summary({ id: 'c3', createdAt: '2020-01-12T10:00:00.000Z' })]);
    expect(groups.map(({ label, cases: items }) => [label === 'Today', items.length])).toStrictEqual([[true, 2], [false, 1]]);
  });
});

describe('a new case for a known patient', () => {
  it('finds earlier cases by number whatever the letter case', () => {
    expect(earlierCases([summary()], ' h-10482 ')).toHaveLength(1);
    expect(earlierCases([summary()], 'H-1048')).toHaveLength(0);
    expect(earlierCases([summary()], '')).toHaveLength(0);
  });

  it('compares names loosely and moves the age on', () => {
    expect(sameName('asha  rao ', 'Asha Rao')).toBe(true);
    expect(sameName('Asha Roy', 'Asha Rao')).toBe(false);
    expect(ageNow(54, '2024-01-01T00:00:00.000Z', new Date('2026-12-26T00:00:00.000Z'))).toBe(56);
  });

  it('suggests each procedure once', () => {
    expect(recent([summary(), summary({ procedure: 'colonoscopy' }), summary({ procedure: '' })], 'procedure')).toHaveLength(1);
  });
});

describe('the trash', () => {
  const cut = (caseId: string, from: number, createdAt: string): TrashEntry => ({
    caseId,
    patient: summary().patient,
    departmentName: 'Endoscopy',
    caseCreatedAt: createdAt,
    item: { kind: 'cut', cut: { id: `${caseId}${from}`, in: from, out: from + 5, by: 'user', acceptedBy: 'nurse', createdAt, restoredAt: null } },
  });

  it('puts the latest trimmed case first and its parts in recording order', () => {
    const groups = groupTrash([cut('a', 30, '2026-01-01T00:00:00.000Z'), cut('b', 1, '2026-02-01T00:00:00.000Z'), cut('a', 5, '2026-01-02T00:00:00.000Z')], '');
    expect(groups.map((group) => group.map(({ item }) => item.kind === 'cut' && item.cut.id))).toStrictEqual([['b1'], ['a5', 'a30']]);
    expect(groupTrash([cut('a', 1, '2026-01-01T00:00:00.000Z')], 'nobody')).toStrictEqual([]);
  });
});

describe('words and order', () => {
  it('names known actions and leaves others as they are', () => {
    expect(actionWords('cut.add')).toBe('Cut a part');
    expect(actionWords('something.new')).toBe('something.new');
    expect(deviceLabel({ id: 'simulated:2', name: 'x', simulated: true })).toBe('Test picture 2');
  });

  it('moves an item and ignores moves off the ends', () => {
    expect(move([1, 2, 3], 2, 0)).toStrictEqual([3, 1, 2]);
    expect(move([1, 2, 3], 0, -1)).toStrictEqual([1, 2, 3]);
  });
});
