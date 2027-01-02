import { expect, APIRequestContext } from "@playwright/test";

// Provided by Node at run time; declared here so tsc does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/** Where the API of GreenMail (start.sh) is, such as http://127.0.0.1:3080. */
export const MAIL_API = process.env.MAIL_API ?? "";

export type Mail = { subject: string; mimeMessage: string };

/** The mails that arrived for the address. The mail server knows an address from its first mail. */
export async function mailsTo(
  request: APIRequestContext,
  address: string,
): Promise<Mail[]> {
  const users = await request.get<{ email: string }[]>(`${MAIL_API}/api/user`);
  expect(users.status()).toBe(200);
  const known = await users.json();
  if (!known.some(({ email }) => email === address)) return [];
  const mails = await request.get<Mail[]>(
    `${MAIL_API}/api/user/${encodeURIComponent(address)}/messages`,
  );
  expect(mails.status()).toBe(200);
  return mails.json();
}

/** The only mail that arrived for the address. */
export async function onlyMailTo(
  request: APIRequestContext,
  address: string,
): Promise<Mail> {
  let mails: Mail[] = [];
  await expect
    .poll(
      async () => {
        mails = await mailsTo(request, address);
        return mails.length;
      },
      { message: `mails to ${address}` },
    )
    .toBe(1);
  return mails[0];
}

/** The page in the mail. These tests use names in ASCII, so the mail has it as it is. */
export function mailHtml(mail: Mail): string {
  const html = /<html>.*<\/html>/s.exec(mail.mimeMessage)?.[0];
  if (html === undefined) throw new Error(`No page in ${mail.mimeMessage}`);
  return html;
}
