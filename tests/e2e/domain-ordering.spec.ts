import { expect, test } from "@playwright/test";
import postgres from "postgres";
import type { DomainResponse } from "@/lib/dto/domain.dto";

test("domains and the service selector use hostname order while preserving the default", async ({ page, request }) => {
  const baseUrl = new URL(test.info().project.use.baseURL ?? "http://localhost:3100");
  const localHosts = ["localhost", "127.0.0.1", "[::1]"];
  expect(localHosts.includes(baseUrl.hostname), "The test requires a localhost app").toBe(true);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("The test requires a localhost DATABASE_URL");
  expect(localHosts.includes(new URL(databaseUrl).hostname), "The test requires a localhost database").toBe(true);

  const originalResponse = await request.get("/api/domains");
  expect(originalResponse.ok()).toBe(true);
  const originalDomains: DomainResponse[] = await originalResponse.json();
  const originalDefaults = originalDomains.filter((domain) => domain.isDefault);
  const suffix = `ordering-${Date.now().toString(36)}`;
  const fixtures = [
    { name: "First label", domain: `zulu-${suffix}.example.test`, isDefault: true },
    { name: "Middle label", domain: `Beta-${suffix}.example.test`, isDefault: false },
    { name: "Last label", domain: `alpha-${suffix}.example.test`, isDefault: false },
  ];
  const expectedDomains = [fixtures[2], fixtures[1], fixtures[0]];
  const optionLabel = (domain: typeof fixtures[number]) =>
    `${domain.name} (${domain.domain})${domain.isDefault ? " - Default" : ""}`;
  const createdIds: string[] = [];
  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 5 });

  try {
    for (const fixture of fixtures) {
      const response = await request.post("/api/domains", {
        data: { ...fixture, isDefault: false, useWildcardCert: false, certResolver: "" },
      });
      expect(response.ok()).toBe(true);
      createdIds.push((await response.json()).id);
    }
    // Change only default flags so existing domain metadata is preserved.
    await sql.begin(async (tx) => {
      await tx`UPDATE domains SET is_default = false WHERE is_default = true`;
      await tx`UPDATE domains SET is_default = true WHERE id = ${createdIds[0]}`;
    });

    const listResponse = await request.get("/api/domains");
    expect(listResponse.ok()).toBe(true);
    const domains: DomainResponse[] = await listResponse.json();
    expect(domains.filter((domain) => createdIds.includes(domain.id)).map((domain) => domain.domain))
      .toEqual(expectedDomains.map((domain) => domain.domain));

    await page.goto("/domains");
    await expect(page.locator("tbody tr").filter({ hasText: suffix }).locator("td:nth-child(3) code"))
      .toHaveText(expectedDomains.map((domain) => domain.domain));

    await page.goto("/services/add");
    const domainSelector = page.locator('label[for="domain"]').locator("..").getByRole("combobox");
    await expect(domainSelector).toHaveText(optionLabel(fixtures[0]));
    await domainSelector.click();
    const options = page.getByRole("option").filter({ hasText: suffix });
    await expect(options).toHaveText(expectedDomains.map(optionLabel));
    await options.first().click();
    await expect(domainSelector).toHaveText(optionLabel(fixtures[2]));
  } finally {
    try {
      try {
        const deleted = await Promise.all(createdIds.map((id) => request.delete(`/api/domains/${id}`)));
        for (const response of deleted) expect(response.ok()).toBe(true);
      } finally {
        await sql.begin(async (tx) => {
          if (createdIds.length > 0) {
            await tx`UPDATE domains SET is_default = false WHERE id IN ${tx(createdIds)}`;
          }
          for (const originalDefault of originalDefaults) {
            await tx`UPDATE domains SET is_default = true WHERE id = ${originalDefault.id}`;
          }
        });
      }
    } finally {
      await sql.end({ timeout: 5 });
    }
  }
});
