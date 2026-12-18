import type {
  ButtonHTMLAttributes, HTMLAttributes, ReactNode,
} from 'react';
import { Link, type LinkProps } from 'react-router-dom';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonStyle {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Full width of its container. */
  block?: boolean;
}

function buttonClass({ variant = 'primary', size = 'md', block }: ButtonStyle, extra?: string): string {
  return [
    'btn', `btn--${variant}`, size !== 'md' && `btn--${size}`, block && 'btn--block', extra,
  ].filter(Boolean).join(' ');
}

/** The site's only button. `busy` disables it and shows a spinner next to the label. */
export function Button({
  variant, size, block, busy = false, className, type = 'button', disabled, children, ...rest
}: ButtonStyle & { busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={buttonClass({ variant, size, block }, className)}
      disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** A router link that looks like a button. */
export function ButtonLink({ variant, size, block, className, ...rest }: ButtonStyle & LinkProps) {
  return <Link className={buttonClass({ variant, size, block }, className)} {...rest} />;
}

export function Card({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section className={['card', className].filter(Boolean).join(' ')} {...rest} />;
}

export type NoticeTone = 'info' | 'success' | 'error';

/** Inline feedback. Callers pass `role="alert"` or `role="status"` so screen readers announce it. */
export function Notice({ tone = 'info', className, ...rest }: { tone?: NoticeTone } & HTMLAttributes<HTMLParagraphElement>) {
  return <p className={['notice', `notice--${tone}`, className].filter(Boolean).join(' ')} {...rest} />;
}

/** Label above its control, with an optional hint below. */
export function Field({ label, hint, error, children }: {
  label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode;
}) {
  return (
    <label className={`field${error ? ' field--invalid' : ''}`}>
      <span>{label}</span>
      {children}
      {error ? <span className="field-error" role="alert">{error}</span>
        : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Loading({ label = 'Loading...', page = false }: { label?: string; page?: boolean }) {
  return (
    <p className={`loading-line${page ? ' page-loading' : ''}`} role="status">
      <span className="spinner" aria-hidden="true" />{label}
    </p>
  );
}

export function PageHead({ title, lead }: { title: ReactNode; lead?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {lead ? <p className="page-lead">{lead}</p> : null}
    </header>
  );
}

/** "Signed in as …" with a sign-out button, shown on account pages. */
export function AccountBar({ email, busy = false, onSignOut }: {
  email: string; busy?: boolean; onSignOut: () => void;
}) {
  return (
    <div className="account-bar">
      <span>Signed in as <strong>{email}</strong></span>
      <Button variant="secondary" size="sm" disabled={busy} onClick={onSignOut}>Sign out</Button>
    </div>
  );
}
