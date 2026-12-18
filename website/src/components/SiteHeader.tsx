import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { usePartnerMenuLink } from '../hooks/usePartnerMenuLink';
import { openPrivacyChoices } from '../services/analytics';
import { ButtonLink } from './ui';

// The home hero and the account pages already carry their own primary action.
const HIDE_CTA = new Set(['/', '/profile', '/partners']);

/** Brand, the main call to action and the menu; the same on every page. */
export default function SiteHeader() {
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const partnerMenuLink = usePartnerMenuLink();
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const close = () => setMenuOpen(false);
  const current = (path: string) => (pathname === path ? 'page' as const : undefined);

  useEffect(() => setMenuOpen(false), [pathname]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (!actionsRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <header className="site-header">
      <Link to="/" className="brand-lockup" aria-label="KidoCoach home">
        <img className="brand-mark" src="/logo-96.png?v=9e729603" width="40" height="40" alt="" aria-hidden="true" />
        <span className="brand-name">KidoCoach</span>
      </Link>

      <div className="site-header-actions" ref={actionsRef}>
        {!HIDE_CTA.has(pathname) && (
          <ButtonLink to="/#early-access" size="sm" className="site-header-cta">Join Early Access</ButtonLink>
        )}
        <button
          className={`burger ${menuOpen ? 'open' : ''}`}
          type="button"
          aria-label="Menu"
          aria-expanded={menuOpen}
          aria-controls="site-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span />
          <span />
          <span />
        </button>

        {menuOpen && (
          <nav id="site-menu" className="menu-sheet" aria-label="Site">
            <Link to="/" aria-current={current('/')} onClick={close}>Home</Link>
            <Link to="/profile" aria-current={current('/profile')} onClick={close}>Profile</Link>
            {partnerMenuLink && (
              <Link to="/partners" aria-current={current('/partners')} onClick={close}>
                {partnerMenuLink}
              </Link>
            )}
            <div className="menu-divider" role="separator" />
            <Link to="/terms" aria-current={current('/terms')} onClick={close}>Terms and Conditions</Link>
            <Link to="/terms#refunds" onClick={close}>Refund Policy</Link>
            <Link to="/privacy" aria-current={current('/privacy')} onClick={close}>Privacy Policy</Link>
            <button type="button" onClick={() => { close(); openPrivacyChoices(); }}>
              Privacy choices
            </button>
          </nav>
        )}
      </div>
    </header>
  );
}
