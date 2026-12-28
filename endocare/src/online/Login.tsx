import type { ComponentType, FormEvent, InputHTMLAttributes, ReactNode } from 'react';
import { useState } from 'react';
import { FcGoogle } from 'react-icons/fc';
import { LuEye, LuEyeOff, LuKeyRound, LuLock, LuMail, LuUser } from 'react-icons/lu';

import { Button, Field, Input } from '../renderer/endocare/ui/controls.tsx';
import logo from '../renderer/endocare/ui/logo.png';
import { call } from './call.ts';

type Step = 'login' | 'register' | 'confirm' | 'forgot' | 'reset';

const words: Record<Step, { title: string, about: string, action: string }> = {
  login: { title: 'Welcome back', about: 'Sign in to open your cases.', action: 'Sign in' },
  register: { title: 'Create your account', about: 'It takes a minute. We’ll email you a code to confirm your address.', action: 'Sign up' },
  confirm: { title: 'Check your email', about: '', action: 'Confirm' },
  forgot: { title: 'Forgot your password?', about: 'We’ll email you a code to choose a new one. This also works if you usually use Google.', action: 'Send code' },
  reset: { title: 'Choose a new password', about: '', action: 'Save and sign in' },
};

/** The page around every screen someone sees between the home page and their cases. */
export const Door = ({ children }: { children: ReactNode }) => (
  <div className="door">
    <div className="door-card">
      <main>
        <a className="brand" href="/"><img src={logo} alt="" width={28} height={28} />EndoCare</a>
        <div className="door-middle">{children}</div>
      </main>
      <aside>
        <div>
          <h2>Every monitor.<br />One recording.</h2>
          <p>Record a whole procedure room at once, and keep every channel in step.</p>
        </div>
        <p className="door-beta"><span>Beta</span></p>
      </aside>
    </div>
  </div>
);

export function IconField({ label, icon: Icon, note, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string, icon: ComponentType, note?: string | undefined }) {
  const [shown, setShown] = useState(false);
  const secret = props.type === 'password';
  return (
    <Field label={label} note={note}>
      {(names) => (
        <div className="icon-field">
          <Icon />
          <Input {...names} {...props} type={secret && shown ? 'text' : props.type} />
          {secret && <button type="button" aria-label="Show password" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? <LuEye /> : <LuEyeOff />}</button>}
        </div>
      )}
    </Field>
  );
}

export function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [step, setStep] = useState<Step>(globalThis.location.pathname === '/register' ? 'register' : 'login');
  const [form, setForm] = useState({ name: '', email: '', password: '', code: '' });
  const [failure, setFailure] = useState(() => (new URLSearchParams(globalThis.location.search).has('google') ? 'Google sign-in didn’t work. Try again, or use your email and password.' : null));
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function go(next: Step) {
    setStep(next);
    if (next === 'login' || next === 'register') globalThis.history.replaceState(null, '', next === 'login' ? '/sign-in' : '/register');
    setFailure(null);
    setNote(null);
    setForm((current) => ({ ...current, code: '', ...((next === 'reset' || next === 'register') && { password: '' }) }));
  }

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setFailure(null);
    setNote(null);
    try {
      await work();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Something went wrong.');
    }
    setBusy(false);
  }

  const email = form.email.trim();
  const { password } = form;
  const code = form.code.replaceAll(/\s/gu, '');

  async function signIn() {
    const { confirm } = await call('signIn', { email, password });
    if (confirm) go('confirm'); else await onDone();
  }

  const actions: Record<Step, () => Promise<void>> = {
    login: signIn,
    register: async () => { await call('register', { name: form.name, email, password }); go('confirm'); },
    confirm: async () => { await call('verify', { email, code, password }); await onDone(); },
    forgot: async () => { await call('forgot', { email }); go('reset'); },
    reset: async () => { await call('reset', { email, code, password }); await signIn(); },
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy) attempt(actions[step]);
  }

  const resend = () => attempt(async () => {
    await (step === 'confirm' ? call('resend', { email }) : call('forgot', { email }));
    setNote('A new code is on its way.');
  });

  const field = (key: keyof typeof form) => ({ name: key, required: true, value: form[key], onChange: (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value })) });
  const newPassword = step === 'register' || step === 'reset';
  const withCode = step === 'confirm' || step === 'reset';

  const entering = step === 'login' || step === 'register';

  return (
    <Door>
      <h1>{words[step].title}</h1>
      <p className="quiet">{withCode ? `If ${email} can be used here, a 6-digit code is on its way to it. Look in spam too.` : words[step].about}</p>

      <form key={step} onSubmit={submit}>
        {step === 'register' && <IconField label="Name" icon={LuUser} {...field('name')} placeholder="Enter your name" autoComplete="name" maxLength={120} />}
        {!withCode && <IconField label="Email" icon={LuMail} {...field('email')} type="email" placeholder="Enter your email" autoComplete="username" maxLength={254} />}
        {withCode && <IconField label="Code" icon={LuKeyRound} {...field('code')} placeholder="Enter the 6 digits" inputMode="numeric" autoComplete="one-time-code" maxLength={12} autoFocus />}
        {(step === 'login' || newPassword) && (
          <IconField label={step === 'reset' ? 'New password' : 'Password'} icon={LuLock} {...field('password')} type="password" placeholder={newPassword ? 'At least 10 characters' : 'Enter your password'} autoComplete={newPassword ? 'new-password' : 'current-password'} minLength={newPassword ? 10 : undefined} maxLength={128} />
        )}
        {step === 'login' && <button type="button" className="door-link door-forgot" onClick={() => go('forgot')}>Forgot password?</button>}
        {failure != null && <p className="door-failure" role="alert">{failure}</p>}
        {note != null && <p className="quiet" role="status">{note}</p>}
        <Button kind="primary" type="submit" disabled={busy} aria-busy={busy}>{words[step].action}</Button>
      </form>

      {entering && (
        <>
          <div className="door-or"><span>or</span></div>
          <a className="button outline" href="/api/google"><FcGoogle />Continue with Google</a>
        </>
      )}

      <p className="door-foot">
        {step === 'login' && <>Don’t have an account? <button type="button" className="door-link" onClick={() => go('register')}>Sign up</button></>}
        {step === 'register' && <>Already have an account? <button type="button" className="door-link" onClick={() => go('login')}>Sign in</button></>}
        {withCode && <button type="button" className="door-link" disabled={busy} onClick={resend}>Send another code</button>}
        {!entering && <button type="button" className="door-link" onClick={() => go('login')}>Back to sign in</button>}
      </p>
      {step === 'register' && <p className="door-terms">By signing up you agree to the <a href="/terms.html">terms</a> and <a href="/privacy.html">privacy notice</a>.</p>}
    </Door>
  );
}
