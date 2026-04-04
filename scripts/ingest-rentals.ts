import path from "node:path";

import { runIngest } from "@/lib/ingest/run-ingest";

async function main() {
  const root = process.cwd();
  const listings = await runIngest({
    sourceCsvPath: path.join(root, "data/hengdian_rent_data.csv"),
    outputPath: path.join(root, "data/generated/listings.json"),
    dbPath: path.join(root, "data/generated/listings.db"),
    geocodeCachePath: path.join(root, "data/generated/geocode-cache.json"),
    overridePath: path.join(root, "data/manual/geocode-overrides.json"),
  });

  console.log(`Ingest complete: ${listings.length} listings -> data/generated/listings.db`);
}

void main();
