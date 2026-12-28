import { useCallback, useEffect, useState } from 'react';
import { LuFolder, LuSettings2, LuTrash2 } from 'react-icons/lu';

import type { AppInfo, RecordingStatus, Settings } from '../../common/endocare/types.ts';
import { CaseScreen } from './case/CaseScreen.tsx';
import { CasesScreen } from './library/CasesScreen.tsx';
import { SettingsScreen } from './library/SettingsScreen.tsx';
import { TrashScreen } from './library/TrashScreen.tsx';
import { clock, size } from './ui/format.ts';
import logo from './ui/logo.png';

export type Route = { screen: 'cases' } | { screen: 'case', caseId: string } | { screen: 'trash' } | { screen: 'settings' };

const places = [
  { screen: 'cases', label: 'Cases', icon: LuFolder },
  { screen: 'trash', label: 'Trash', icon: LuTrash2 },
  { screen: 'settings', label: 'Settings', icon: LuSettings2 },
] as const;

export function App() {
  const [route, setRoute] = useState<Route>({ screen: 'cases' });
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [recording, setRecording] = useState<RecordingStatus | null>(null);

  useEffect(() => {
    window.endocare.getSettings().then(setSettings);
    const stopSettings = window.endocare.on('settings', setSettings);
    const stopRecording = window.endocare.on('recording', setRecording);
    return () => { stopSettings(); stopRecording(); };
  }, []);

  useEffect(() => { window.endocare.getInfo().then(setInfo); }, [route, settings]);

  const openCase = useCallback((caseId: string) => setRoute({ screen: 'case', caseId }), []);
  const goHome = useCallback(() => setRoute({ screen: 'cases' }), []);

  if (settings == null) return null;
  const { online } = window.endocare;
  const here = route.screen === 'case' ? 'cases' : route.screen;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src={logo} alt="" width={22} height={22} />
          EndoCare
          {window.endocare.online != null && <span className="beta">Beta</span>}
        </div>
        {recording != null && (
          <button type="button" className="nav-live" onClick={() => openCase(recording.caseId)}>
            <span className="live-dot" />
            <span>{recording.state === 'finishing' ? 'Saving' : 'Recording'}</span>
            <span className="time">{clock(Math.max(0, ...recording.channels.map(({ seconds }) => seconds)))}</span>
          </button>
        )}
        <nav aria-label="Main">
          {places.map(({ screen, label, icon: Icon }) => (
            <button key={screen} type="button" className="nav-item" aria-current={here === screen ? 'page' : undefined} onClick={() => setRoute({ screen })}>
              <Icon />
              {label}
            </button>
          ))}
        </nav>
        {info != null && (
          <div className="foot">
            {info.ffmpeg == null && <span>FFmpeg is missing</span>}
            {online == null && <span>{size(info.freeBytes)} free</span>}
            <span className="truncate">{info.operator}</span>
            {online != null && <span className="truncate">{online.teamName}</span>}
            {online != null && <button type="button" className="sign-out" disabled={recording != null} onClick={() => { online.signOut(); }}>Sign out</button>}
          </div>
        )}
      </aside>
      <main className="main">
        {route.screen === 'cases' && <CasesScreen settings={settings} onOpen={openCase} />}
        {route.screen === 'case' && <CaseScreen key={route.caseId} caseId={route.caseId} settings={settings} recording={recording?.caseId === route.caseId ? recording : null} onBack={goHome} />}
        {route.screen === 'trash' && <TrashScreen onOpen={openCase} />}
        {route.screen === 'settings' && <SettingsScreen settings={settings} />}
      </main>
    </div>
  );
}
