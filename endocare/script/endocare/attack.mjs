// What a hostile page could try from inside the running window. Every attempt must fail.
//   node script/endocare/drive.ts --shots shots script/endocare/attack.mjs
export default async function attack({ page }) {
  const check = (name, ok, detail = '') => {
    console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
    if (!ok) process.exitCode = 1;
  };
  const blocked = async (name, code) => {
    const result = await page.eval(`(async () => { try { return await (${code}) } catch (error) { return 'blocked: ' + error.message } })()`);
    check(name, String(result).startsWith('blocked'), String(result));
  };
  const made = await page.newCase({ name: '<img src=x onerror=globalThis.owned=1>' });
  await page.send('Page.reload');
  await page.wait('text=New case');
  await page.pause(500);

  check('no Node in the page', await page.eval("typeof require === 'undefined' && typeof process === 'undefined' && typeof module === 'undefined'"));
  check('a name with HTML in it stays text', await page.eval("globalThis.owned === undefined && document.body.textContent.includes('<img src=x')"));
  await blocked('network request', "fetch('http://127.0.0.1:9/').then(() => 'sent')");
  await blocked('reading a file', "fetch('file:///C:/Windows/win.ini').then((r) => r.text())");
  await blocked('eval', "(0, eval)('1 + 1')");
  await blocked('HTML injection', "(document.body.insertAdjacentHTML('beforeend', '<b>x</b>'), 'injected')");
  await blocked('unknown case', "endocare.getCase(crypto.randomUUID()).then(() => 'opened')");
  await blocked('path as a case id', String.raw`endocare.getCase('..\\..\\Windows').then(() => 'opened')`);
  await blocked('path in a hospital number', "endocare.createCase({ patient: { hospitalNumber: '../../x', name: 'x', age: null, sex: null }, departmentId: crypto.randomUUID(), procedure: '', doctor: '' }).then(() => 'made')");
  await blocked('made-up file token', `endocare.importVideos('${made.id}', crypto.randomUUID(), [{ token: crypto.randomUUID(), channelId: crypto.randomUUID() }]).then(() => 'imported')`);
  await blocked('device with FFmpeg options', "endocare.getSettings().then(async (s) => { s.departments[0].channels[0].device = 'video=x -f null'; await endocare.saveDepartments(s.departments); const c = await endocare.createCase({ patient: { hospitalNumber: 'H-9', name: 'x', age: null, sex: null }, departmentId: s.departments[0].id, procedure: '', doctor: '' }); return endocare.startRecording(c.id) }).then(() => 'recording')");
  await page.eval("window.open('https://example.com'); location.href = 'https://example.com'; 0");
  await page.pause(500);
  check('the window can\'t be sent elsewhere', await page.eval("location.href.startsWith('endocare://app/')"));
  check('camera and microphone refused', await page.eval('navigator.mediaDevices.getUserMedia({ video: true }).then(() => false, () => true)'));
  check('bridge can\'t be replaced', await page.eval('(() => { const real = endocare.getCase; try { endocare.getCase = () => 1 } catch {} return endocare.getCase === real })()'));
}
