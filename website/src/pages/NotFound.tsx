import PageShell from '../components/PageShell';
import { ButtonLink } from '../components/ui';

export default function NotFoundPage() {
  return (
    <PageShell>
      <section className="card" style={{ textAlign: 'center' }}>
        <h1>Page not found</h1>
        <p>This page doesn&apos;t exist or has moved.</p>
        <ButtonLink to="/">Go to the home page</ButtonLink>
      </section>
    </PageShell>
  );
}
