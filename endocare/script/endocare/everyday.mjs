// A whole day in the theatre, on the real screens: new patient, record, picture by pedal, stop, cut, export, restore, verify.
//   node script/endocare/drive.ts --shots shots script/endocare/everyday.mjs
import { readdirSync } from 'node:fs';

export default async function everyday({ page, storage }) {
  const check = (name, ok) => {
    console.log(ok ? 'PASS' : 'FAIL', name);
    if (!ok) process.exitCode = 1;
  };
  let file;
  const job = (method, ...rest) => page.eval((name, caseId, more) => globalThis.endocare[name](caseId, crypto.randomUUID(), ...more), method, file.id, rest);

  await page.click('text=New case');
  await page.click('dialog[open] input');
  await page.type('H-7001');
  await page.key('Tab');
  await page.type('Meera Nair');
  await page.key('Enter');
  await page.click('text=Start recording');
  await page.wait('text=Take picture', 20_000);
  await page.pause(5000);
  await page.key('F9');
  await page.pause(2500);
  await page.shot('recording');
  await page.click('text=Stop');
  await page.pause(900);
  await page.click('text=Stop recording');
  await page.wait('text=Export', 25_000);
  await page.shot('review');

  const [{ id }] = await page.eval(() => globalThis.endocare.listCases());
  file = await page.eval((caseId) => globalThis.endocare.getCase(caseId), id);
  const trackIds = file.tracks.map((track) => track.id);
  check('records every channel', file.tracks.length === 4 && file.tracks.every((track) => track.duration > 6));
  check('one pedal press keeps a picture from every channel', file.stills.length === 4);

  file = await page.eval((caseId) => globalThis.endocare.addCut(caseId, { in: 2, out: 4 }), id);
  const trash = await page.eval(() => globalThis.endocare.listTrash());
  check('a cut goes to the trash with the patient\'s name', trash.some(({ item, patient }) => item.kind === 'cut' && patient.name === 'Meera Nair'));
  for (const mode of ['exact', 'fast']) {
    file = await job('exportCase', { mode, trackIds });
    check(`exports every channel (${mode})`, file.exports.at(-1).files.length === 4);
  }
  file = await page.eval((caseId, cutId) => globalThis.endocare.restoreCut(caseId, cutId), id, file.cuts[0].id);
  check('a cut can be restored', file.cuts[0].restoredAt != null);
  const integrity = await job('verifyCase');
  check('the recordings are untouched', integrity.every(({ ok }) => ok));
  const audit = await page.eval(() => globalThis.endocare.listAudit(null));
  check('the activity record is intact and names nobody', audit.intact && !JSON.stringify(audit).includes('Meera'));
  check('no patient name in any path', !readdirSync(storage, { recursive: true }).join('\n').includes('Meera'));
}
