import { expect, test, APIRequestContext } from "@playwright/test";
import { config } from "../../general-config";
import { importXml } from "./local-account-utils";
import { sessionCsrfHeaders } from "./ux-general-utils";

/*
 * Portlets of a spec's own. A spec that changes a portlet's definition, its
 * ratings or its settings publishes one of these, and deletes it afterwards.
 * Only Portal Administrators may see it unless the spec names another group, so
 * other specs' pages don't change.
 */
export interface PublishedPortlet {
  fname: string;
  title: string;
  /** The name in uPortal's portlet.xml, or in the webapp's. */
  portletName: string;
  /** The context path of the portlet's webapp. Default: uPortal's own. */
  webapp?: string;
  description?: string;
  preferences?: Record<string, string>;
  /** Parameters of the definition, such as blockImpersonation. */
  parameters?: Record<string, string>;
  /** Who may see it. Default: Portal Administrators. */
  group?: string;
  /** Default: Development. */
  category?: string;
  /** When it is published, such as 2199-01-01T00:00:00Z. Default: now. */
  published?: string;
  /** Milliseconds the portal waits for it. Default: 20000. */
  timeout?: number;
}

/**
 * A portlet that shows a fixed text, for specs that need any portlet. It's a
 * webapp of its own, so the rewrite of uPortal's built-in portlets keeps it.
 */
export const FIXED_TEXT = "The text of a spec's portlet";
export const TEXT_PORTLET = {
  webapp: "/SimpleContentPortlet",
  portletName: "cms",
  preferences: { content: FIXED_TEXT },
};

let portletCount = 0;

/**
 * An fname nobody else uses. It starts with e2e-, which portlet-modes.spec.ts
 * leaves out of the list of bundled portlets.
 */
export function uniqueFname(prefix: string): string {
  portletCount += 1;
  return `e2e-${prefix}-${Date.now()}-${test.info().workerIndex}-${portletCount}`;
}

/** Publish the portlet as admin. A second call replaces the definition. */
export async function publishPortlet(
  admin: APIRequestContext,
  portlet: PublishedPortlet,
): Promise<void> {
  const webapp =
    portlet.webapp === undefined
      ? "<up:isFramework>true</up:isFramework>"
      : `<up:webAppName>${portlet.webapp}</up:webAppName>`;
  const preferences = Object.entries(portlet.preferences ?? {})
    .map(
      ([name, value]) => `<portlet-preference>
        <name>${name}</name><readOnly>false</readOnly><value>${value}</value>
    </portlet-preference>`,
    )
    .join("\n    ");
  const parameters = Object.entries(portlet.parameters ?? {})
    .map(
      ([name, value]) =>
        `<parameter><name>${name}</name><value>${value}</value></parameter>`,
    )
    .join("\n    ");
  const lifecycle =
    portlet.published === undefined
      ? ""
      : `<lifecycle><published user="system">${portlet.published}</published></lifecycle>`;
  await importXml(
    admin,
    `${portlet.fname}.portlet-definition.xml`,
    `<?xml version="1.0" encoding="UTF-8"?>
<portlet-definition xmlns="https://source.jasig.org/schemas/uportal/io/portlet-definition" xmlns:up="https://source.jasig.org/schemas/uportal" version="4.0">
    <title>${portlet.title}</title>
    <name>${portlet.title}</name>
    <fname>${portlet.fname}</fname>
    <desc>${portlet.description ?? "Published by a Playwright spec"}</desc>
    <type>Portlet</type>
    <timeout>${portlet.timeout ?? 20_000}</timeout>
    <portlet-descriptor>
        ${webapp}
        <up:portletName>${portlet.portletName}</up:portletName>
    </portlet-descriptor>
    ${lifecycle}
    <category>${portlet.category ?? "Development"}</category>
    <group>${portlet.group ?? "Portal Administrators"}</group>
    ${parameters}
    ${preferences}
</portlet-definition>`,
  );
}

/** The portlet's definition as the export API gives it. */
export async function exportedPortlet(
  admin: APIRequestContext,
  fname: string,
): Promise<string> {
  const response = await admin.get<unknown>(
    `${config.url}api/entity/portlet-definition/${fname}`,
  );
  expect(response.status()).toEqual(200);
  return response.text();
}

/**
 * Delete the portlet as admin, unless a test did or never published it.
 * uPortal answers 500 for a portlet that has a rating. Portlet Administration
 * can remove such a portlet.
 */
export async function deletePortlet(
  admin: APIRequestContext,
  fname: string,
): Promise<void> {
  const response = await admin.delete<unknown>(
    `${config.url}api/entity/portlet-definition/${fname}`,
    { headers: await sessionCsrfHeaders(admin) },
  );
  expect([204, 404], `delete ${fname}`).toContain(response.status());
}
