import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import SiteHeader from './SiteHeader';
import SiteFooter from './SiteFooter';

let openedFromApp = false;

/**
 * Pages the mobile app opens (`?app=1` on Terms and Privacy) show the brand only: no menu, call to
 * action or footer links, so the app never leads to web sign-up or checkout (ADR-016). It is kept
 * in memory, so links between those pages stay bare for the visit.
 */
function isOpenedFromApp(search: string): boolean {
  if (new URLSearchParams(search).get('app') === '1') openedFromApp = true;
  return openedFromApp;
}

/** Header, content column and footer shared by every page. `mainClassName` replaces the column for full-width pages. */
export default function PageShell({ width = 'narrow', mainClassName, children }: {
  width?: 'narrow' | 'legal'; mainClassName?: string; children: ReactNode;
}) {
  const bare = isOpenedFromApp(useLocation().search);
  return (
    <div className="page">
      {bare ? (
        <header className="site-header">
          <div className="brand-lockup">
            <img className="brand-mark" src="/logo-96.png?v=9e729603" width="40" height="40" alt="" aria-hidden="true" />
            <span className="brand-name">KidoCoach</span>
          </div>
        </header>
      ) : <SiteHeader />}
      <main className={mainClassName ?? `page-main page-main--${width}`}>{children}</main>
      {!bare && <SiteFooter />}
    </div>
  );
}
