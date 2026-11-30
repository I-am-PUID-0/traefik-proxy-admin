import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Domain } from "@/lib/db/schema";

vi.mock("server-only", () => ({}));

const dbMocks = vi.hoisted(() => ({
  select: vi.fn(),
}));

vi.mock("@/lib/db", async () => {
  const { domains, services } = await import("@/lib/db/schema");
  return {
    db: { select: dbMocks.select },
    domains,
    services,
  };
});

import { DomainService } from "@/lib/services/domain.service";

function domain(id: string, hostname: string, overrides: Partial<Domain> = {}): Domain {
  return {
    id,
    name: hostname,
    domain: hostname,
    description: null,
    useWildcardCert: true,
    certResolver: "letsencrypt",
    certificateConfigs: null,
    isDefault: false,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function mockDomainQueries(rows: Domain[], serviceCounts: Record<string, number> = {}) {
  dbMocks.select.mockReturnValueOnce({
    from: vi.fn().mockResolvedValue(rows),
  });

  for (const row of rows) {
    dbMocks.select.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ count: serviceCounts[row.id] ?? 0 }]),
      }),
    });
  }
}

describe("domain listing", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("sorts by hostname ignoring case while preserving domain metadata", async () => {
    const certificateConfigs = [{
      name: "Beta certificate",
      main: "beta.example.test",
      sans: ["app.beta.example.test"],
      certResolver: "letsencrypt",
    }];
    const zulu = domain("zulu", "zulu.example.test", { name: "First label", isDefault: true });
    const beta = domain("beta", "beta.example.test", {
      certificateConfigs: JSON.stringify(certificateConfigs),
    });
    const alpha = domain("alpha", "Alpha.example.test", { name: "Last label" });
    const rows = [zulu, beta, alpha];
    mockDomainQueries(rows, { zulu: 9, beta: 3 });

    const result = await DomainService.getAllDomains();

    expect(result).toEqual([
      { ...alpha, serviceCount: 0, parsedCertificateConfigs: [] },
      { ...beta, serviceCount: 3, parsedCertificateConfigs: certificateConfigs },
      { ...zulu, serviceCount: 9, parsedCertificateConfigs: [] },
    ]);
    expect(rows.map((row) => row.id)).toEqual(["zulu", "beta", "alpha"]);
  });

  it("uses a consistent order when hostnames differ only in case", async () => {
    mockDomainQueries([
      domain("uppercase", "Alpha.example.test"),
      domain("lowercase", "alpha.example.test"),
    ]);

    const result = await DomainService.getAllDomains();

    expect(result.map((row) => row.id)).toEqual(["lowercase", "uppercase"]);
  });

  it("returns an empty list when no domains are configured", async () => {
    mockDomainQueries([]);

    await expect(DomainService.getAllDomains()).resolves.toEqual([]);
    expect(dbMocks.select).toHaveBeenCalledTimes(1);
  });
});
