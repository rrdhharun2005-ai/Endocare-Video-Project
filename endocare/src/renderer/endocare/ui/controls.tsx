import type { ButtonHTMLAttributes, ComponentType, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { useEffect, useId, useRef } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { kind?: 'primary' | 'secondary' | 'plain' | 'live', icon?: ComponentType }

export function Button({ kind = 'secondary', icon: Icon, children, className = '', ...props }: ButtonProps) {
  return (
    <button type="button" className={`button ${kind} ${className}`} {...props}>
      {Icon != null && <Icon />}
      {children}
    </button>
  );
}

/** A button that is only a picture. The label is read aloud and shown as a tooltip. */
export function IconButton({ label, icon: Icon, className = '', ...props }: Omit<ButtonProps, 'children' | 'icon' | 'kind'> & { label: string, icon: ComponentType }) {
  return <button type="button" className={`button plain icon ${className}`} aria-label={label} title={label} {...props}><Icon /></button>;
}

export function Field({ label, note, error, children }: { label: string, note?: ReactNode, error?: string | null | undefined, children: (props: { id: string, 'aria-invalid': boolean, 'aria-describedby': string }) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      {children({ id, 'aria-invalid': error != null, 'aria-describedby': `${id}-note` })}
      {error == null ? note != null && <span className="field-note" id={`${id}-note`}>{note}</span> : <span className="field-error" id={`${id}-note`} role="alert">{error}</span>}
    </div>
  );
}

export const Input = ({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) => <input className={`input ${className}`} autoComplete="off" spellCheck={false} {...props} />;
export const Select = ({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={`input ${className}`} {...props} />;

export function Segments<T extends string>({ label, value, options, onChange }: { label: string, value: T, options: { value: T, label: string }[], onChange: (value: T) => void }) {
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  );
}

/** Native <dialog>: focus trap, Escape and the top layer come with it. `locked` keeps it open while work is running. */
export function Dialog({ open, onClose, title, description, wide = false, locked = false, footer, children }: {
  open: boolean, onClose: () => void, title: string, description?: ReactNode, wide?: boolean, locked?: boolean, footer?: ReactNode, children?: ReactNode,
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog == null || dialog.open === open) return;
    if (open) dialog.showModal();
    else dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? 'wide' : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!locked) onClose(); }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        {description != null && <p>{description}</p>}
      </header>
      {children != null && <div className="dialog-body">{children}</div>}
      {footer != null && <footer className="dialog-foot">{footer}</footer>}
    </dialog>
  );
}

export function Progress({ fraction, label }: { fraction: number, label: string }) {
  const width = Math.min(1, Math.max(0, fraction));
  return <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width * 100)}><i style={{ transform: `scaleX(${width})` }} /></div>;
}

export function Empty({ title, children, actions }: { title: string, children?: ReactNode, actions?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children != null && <p>{children}</p>}
      {actions != null && <div className="actions">{actions}</div>}
    </div>
  );
}
