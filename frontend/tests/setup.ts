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

// jsdom has neither showModal() nor close(). Focus, Escape and the inert page: see e2e/dialog.spec.ts.
// The tests in the node environment have no DOM at all
if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal = function () {
    // A browser refuses it too
    if (!this.isConnected) throw new DOMException('The dialog is not in the document', 'InvalidStateError');
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return;
    this.open = false;
    // Asynchronous, as in a browser
    queueMicrotask(() => this.dispatchEvent(new Event('close')));
  };
}
