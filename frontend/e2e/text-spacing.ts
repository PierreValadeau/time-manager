import type { Page } from '@playwright/test';

// Values of WCAG 1.4.12
const CSS = '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }';

// Not addStyleTag: the CSP refuses its <style>
export const widenTextSpacing = (page: Page) =>
  page.evaluate(`{
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(${JSON.stringify(CSS)});
    document.adoptedStyleSheets = [sheet];
  }`);
