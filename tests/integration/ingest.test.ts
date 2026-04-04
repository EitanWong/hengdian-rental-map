import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { runIngest } from "@/lib/ingest/run-ingest";
import { createSqliteListingsRepository } from "@/lib/server/listings-db";

describe("runIngest", () => {
  it("uses manual overrides and produces stable output", async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "hengdian-ingest-"));
    const csvPath = path.join(tempDir, "sample.csv");
    const outputPath = path.join(tempDir, "listings.json");
    const dbPath = path.join(tempDir, "listings.db");
    const cachePath = path.join(tempDir, "cache.json");
    const overridesPath = path.join(tempDir, "overrides.json");

    await fs.writeFile(
      csvPath,
      [
        "title,url,price_monthly,community,region,address,room_type,area_sqm,floor_info,rent_type,orientation,is_elevator,decoration,payment_terms,contact_name,contact_role",
        "测试房,https://example.com/fangyuan/1,1200,示例小区,横店 新时代,长征路,1室1厅,48,中层(共6层),整租,南,有,精装修,付1押1,张三,经纪人",
      ].join("\n"),
      "utf8",
    );
    await fs.writeFile(
      overridesPath,
      JSON.stringify({
        "示例小区 | 长征路 | 新时代": {
          lat: 29.199,
          lng: 120.399,
          source: "manual",
          query: "manual",
          formattedAddress: "manual",
        },
      }),
      "utf8",
    );

    const listings = await runIngest({
      sourceCsvPath: csvPath,
      outputPath,
      dbPath,
      geocodeCachePath: cachePath,
      overridePath: overridesPath,
    });

    expect(listings).toHaveLength(1);
    expect(listings[0]?.lat).toBe(29.199);
    expect(listings[0]?.locationSource).toBe("manual");

    const rerun = await runIngest({
      sourceCsvPath: csvPath,
      outputPath,
      dbPath,
      geocodeCachePath: cachePath,
      overridePath: overridesPath,
    });

    expect(rerun[0]?.aiSummary).toBeTruthy();

    const repository = createSqliteListingsRepository(dbPath);
    const best = await repository.queryListings({
      mode: "best",
      region: "新时代",
      minPrice: 1000,
      maxPrice: 1300,
      bounds: {
        minLng: 120.3,
        minLat: 29.1,
        maxLng: 120.5,
        maxLat: 29.3,
      },
    });

    expect(best).toHaveLength(1);
    expect(best[0]?.community).toBe("示例小区");
  });
});
