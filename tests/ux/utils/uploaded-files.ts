import { expect, Page } from "@playwright/test";

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const Buffer: { from(bytes: number[]): Uint8Array };

// Every byte value, so that a change of the encoding shows
const CONTENT = Array.from({ length: 5000 }, (_, index) => index % 256);

/** A file for setInputFiles(). */
export function uploadFile(name: string) {
  return {
    name,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(CONTENT),
  };
}

/**
 * Expect the address to give the uploaded file's bytes, with the page's
 * session. It tries again for a while: Tomcat remembers for 5 seconds that a
 * file wasn't there before the upload.
 */
export async function expectUploadedFile(
  page: Page,
  url: string,
): Promise<void> {
  await expect(async () => {
    const response = await page.evaluate(async (address) => {
      const answer = await globalThis.fetch(address);
      const body = await answer.arrayBuffer();
      return { status: answer.status, bytes: [...new Uint8Array(body)] };
    }, url);
    expect(response.status).toBe(200);
    expect(response.bytes).toEqual(CONTENT);
  }).toPass({ timeout: 15_000 });
}
