import type { ReactNode } from 'react';

/** Title on the left, actions on the right, content scrolls below. */
export function Page({ title, actions, children }: { title: string, actions?: ReactNode, children: ReactNode }) {
  return (
    <div className="page">
      <div className="page-drag" />
      <header className="page-head">
        <h1>{title}</h1>
        {actions}
      </header>
      <div className="page-body">{children}</div>
    </div>
  );
}
