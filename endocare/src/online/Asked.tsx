import logo from '../renderer/endocare/ui/logo.png';

const asked = [
  ['A folder for each patient', 'Each case holds one patient’s details, recordings, pictures and cuts together. Files are named by number, never by the patient’s name.'],
  ['Files stored from the capture card', 'Each input the computer shows as a camera is recorded as its own video. If recording is interrupted, EndoCare finishes saving it the next time you open it on that computer.'],
  ['Channels that can be added or removed', 'Every department has its own list, up to sixteen channels. Each procedure can use all of them or only some.'],
  ['All channels shown and edited together', 'They play on one clock, and one cut applies to them all.'],
  ['Trimmed parts kept, with the patient’s name', 'Cuts wait in Trash beside the name and can be restored.'],
  ['Pictures from the video for reports', 'Take one from every channel at the same moment with a button, a key or a foot pedal that works as a keyboard.'],
  ['Forgotten recordings trimmed', 'When every channel sits blank or still for 20 seconds or more at the end, EndoCare offers to trim it. You decide.'],
] as const;

export const Asked = () => (
  <div className="asked">
    <header>
      <a className="brand" href="/"><img src={logo} alt="" width={28} height={28} />EndoCare</a>
      <a className="button primary" href="/sign-in">Sign in</a>
    </header>
    <main>
      <h1>What the doctor asked for</h1>
      <p>Four monitors, one capture card, and software that recorded only one of the screens. The doctor asked for one simple app to hold all of it.</p>
      <dl>
        {asked.map(([wish, answer]) => <div key={wish}><dt>{wish}</dt><dd>{answer}</dd></div>)}
      </dl>
    </main>
  </div>
);
