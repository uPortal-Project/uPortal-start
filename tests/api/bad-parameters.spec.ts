import { test, expect, APIResponse } from "@playwright/test";
import { config } from "../general-config";
import { loginViaApi } from "../ux/utils/ux-general-utils";

/*
 * Since Tomcat 11, a request with a parameter that Tomcat can't read, or with
 * more parameters than maxParameterCount in etc/tomcat/conf/server.xml, is
 * refused with status 400. A person sees Tomcat's plain page, which must not
 * show an exception.
 */

const FORM = { "Content-Type": "application/x-www-form-urlencoded" };

async function expectBadRequest(response: APIResponse<unknown>): Promise<void> {
  expect(response.status()).toBe(400);
  const body = await response.text();
  expect(body).toContain("HTTP Status 400");
  expect(body).not.toMatch(/exception|\.java|\bat org\./i);
}

for (const [name, query] of Object.entries({
  "a broken percent code": "x=%zz",
  "bytes that aren't UTF-8": "x=%ff",
})) {
  test(`${name} is a bad request on the sign-in`, async ({ request }) => {
    for (const path of [`Login?${query}`, `Login?ticket=ST-1&${query}`]) {
      await expectBadRequest(
        await request.get<unknown>(config.url + path, { maxRedirects: 0 }),
      );
    }
    await expectBadRequest(
      await request.post<unknown>(`${config.url}Login`, {
        headers: FORM,
        data: `userName=student&${query}`,
        maxRedirects: 0,
      }),
    );
  });

  test(`${name} is a bad request on a page and in the API`, async ({
    request,
  }) => {
    await loginViaApi(request, config.users.student);
    for (const path of [
      "f/welcome/normal/render.uP",
      "p/what-is-uportal/max/render.uP",
      "api/v5-1/userinfo",
      "api/v4-3/dlm/layout.json",
    ]) {
      const good = await request.get<unknown>(config.url + path);
      expect(good.status(), path).toBe(200);
      await expectBadRequest(
        await request.get<unknown>(`${config.url}${path}?${query}`),
      );
    }
  });
}

test("a form with more than 10000 fields is refused, and not cut", async ({
  request,
}) => {
  const post = async (fields: number) =>
    request.post<unknown>(`${config.url}Login`, {
      headers: FORM,
      data: Array.from({ length: fields }, () => "f=1").join("&"),
      maxRedirects: 0,
    });
  const allowed = await post(10_000);
  expect(allowed.status()).toBe(302);
  await expectBadRequest(await post(10_001));
});
