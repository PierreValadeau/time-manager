import { useEffect, type RefObject } from 'react';
import { useLocation } from 'react-router';

// Last page shown, shared by the signed-in and signed-out layouts; null until the first one
let lastPathname: string | null = null;

// For the tests: each render must start as a first page
export function resetFocusOnNavigation() {
  lastPathname = null;
}

// Moves the focus to the heading of a new page: without a page load, screen readers announce nothing
// and the focus stays on the previous link, or is lost with it (WCAG 2.4.3).
// The first page is left alone, and so are the search params: filters keep their focus
export function useFocusOnNavigation(headingRef: RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();

  useEffect(() => {
    if (lastPathname !== null && lastPathname !== pathname) headingRef.current?.focus();
    lastPathname = pathname;
  }, [headingRef, pathname]);
}
