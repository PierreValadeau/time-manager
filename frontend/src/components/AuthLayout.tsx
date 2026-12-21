import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ClockIcon } from '@phosphor-icons/react';
import { APP_NAME, usePageTitle } from '../lib/page-title';
import { useFocusOnNavigation } from '../lib/useFocusOnNavigation';
import './AuthLayout.css';

const timeFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

function useCurrentTime(): string {
  const [time, setTime] = useState(() => timeFormat.format(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setTime(timeFormat.format(new Date())), 1000);
    return () => clearInterval(timer);
  }, []);
  return time;
}

type AuthLayoutProps = {
  // Replaces the route title in the heading, e.g. when the link has expired
  title?: string;
  intro?: string;
  // Lets the page focus the heading when its form disappears
  titleRef?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
};

// Shared frame of the signed-out pages: brand, title, intro and decorative clock
function AuthLayout({ title, intro, titleRef, children }: AuthLayoutProps) {
  const routeTitle = usePageTitle();
  const time = useCurrentTime();
  const ownTitleRef = useRef<HTMLHeadingElement>(null);
  const headingRef = titleRef ?? ownTitleRef;
  useFocusOnNavigation(headingRef);

  return (
    <div className="auth-page">
      <main id="main" className="auth-main">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <ClockIcon size={16} />
          </span>
          <span className="brand-name">{APP_NAME}</span>
        </div>

        <div className="auth-intro">
          <h1 ref={headingRef} tabIndex={-1}>
            {title ?? routeTitle}
          </h1>
          {intro && <p className="text-muted">{intro}</p>}
        </div>

        {children}
      </main>

      {/* Decorative panel, hidden on small screens */}
      <div className="auth-aside" aria-hidden="true">
        <p className="auth-clock">{time}</p>
        <span className="auth-rule" />
        <p className="auth-tagline">
          Pointez en un geste. Vos heures sont comptées au plus juste, conformément au droit du travail.
        </p>
      </div>
    </div>
  );
}

export default AuthLayout;