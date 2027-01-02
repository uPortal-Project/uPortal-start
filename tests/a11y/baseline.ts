/*
 * Known accessibility violations, by page, axe rule and node (see
 * key-pages.a11y.ts and docs/browser-a11y-tests.md). To record them again,
 * take the "a11y observed" annotations of an Integration run; keep the list
 * sorted. The ones here come from the esco-content-menu webjar and the
 * Calendar portlet.
 */
export const baseline: Record<string, Record<string, string[]>> = {
  "admin-home": {
    "select-name": ["esco-content-grid >>> select"],
  },
  "faculty-home": {
    label: [".upcal-date-input", 'input[multiple="multiple"]'],
  },
  "staff-home": {
    label: [".upcal-date-input", 'input[multiple="multiple"]'],
  },
  "student-home": {
    label: [".upcal-date-input", 'input[multiple="multiple"]'],
  },
};
