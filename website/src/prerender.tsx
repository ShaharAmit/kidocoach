// Build-time only (vite.config.ts): renders public pages to static HTML so crawlers and AI agents
// read the same text visitors see. Effects don't run here, so nothing loads Firebase or analytics.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import TermsPage from './pages/Terms';
import PrivacyPage from './pages/Privacy';
import RoutineGuidePage from './pages/RoutineGuide';

const PAGES: Record<string, () => ReactElement> = {
  '/terms': () => <TermsPage />,
  '/privacy': () => <PrivacyPage />,
  '/morning-routine-for-kids': () => <RoutineGuidePage variant="morning" />,
  '/bedtime-routine-for-kids': () => <RoutineGuidePage variant="bedtime" />,
  '/visual-routine-schedule-for-kids': () => <RoutineGuidePage variant="visual" />,
};

export function renderPage(path: string): string | null {
  const page = PAGES[path];
  if (!page) return null;
  return renderToStaticMarkup(<StaticRouter location={path}>{page()}</StaticRouter>);
}
