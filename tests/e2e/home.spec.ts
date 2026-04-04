import { expect, test } from "@playwright/test";

test("map-first mobile flow works with fallback map", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByText("Find places that actually feel right.")).toBeVisible();
  await page.getByTestId("show-best-button").click();
  await expect(page.getByText("显示全部")).toBeVisible();
});
