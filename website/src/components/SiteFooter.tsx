import { Link } from 'react-router-dom';
import { openPrivacyChoices } from '../services/analytics';

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-brand">
        <img className="brand-mark" src="/logo-96.png?v=9e729603" width="40" height="40" alt="" aria-hidden="true" />
        <span>KidoCoach — Daily Routine App for Kids</span>
      </div>
      <nav className="site-footer-links" aria-label="Footer navigation">
        <Link to="/morning-routine-for-kids">Morning Routines</Link>
        <Link to="/bedtime-routine-for-kids">Bedtime Routines</Link>
        <Link to="/visual-routine-schedule-for-kids">Visual Schedules</Link>
        <Link to="/profile">Profile</Link>
        <Link to="/terms">Terms</Link>
        <Link to="/terms#refunds">Refund Policy</Link>
        <Link to="/privacy">Privacy</Link>
        <button type="button" className="privacy-choices" onClick={openPrivacyChoices}>
          Privacy choices
        </button>
      </nav>
    </footer>
  );
}
