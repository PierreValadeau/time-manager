import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { resetFocusOnNavigation } from '../src/lib/useFocusOnNavigation';

// The app assumes Europe/Paris, CI runs in UTC: set before any date formatter is built
process.env.TZ = 'Europe/Paris';

// Without Vitest globals, Testing Library does not unmount renders on its own
afterEach(cleanup);
// The last page is kept at module level: without this, a render would inherit the previous test's page
afterEach(resetFocusOnNavigation);
