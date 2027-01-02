/**
 * The message of an assertion about broken behavior. The assertion fails once
 * the defect is fixed, and the message says how to change the test then.
 *
 * @param row The area of the portal that has the defect. docs/browser-tests.md
 *   lists the known defects.
 * @param change What the test has to expect instead.
 */
export function defect(row: string, change: string): string {
  return `Known defect, ${row}. If it is fixed, ${change}`;
}
