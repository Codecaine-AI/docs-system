import { expect, test } from "./fixtures";

// Viewer and navigation keeper flows (AGENTS.md product areas).

test("opens a doc from the tree", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  // The root route lands on the first doc in the tree.
  await expect(main.getByRole("heading", { name: "Field Notes", exact: true })).toBeVisible();
  await expect(main.getByText("Lighthouse keepers log the weather at dawn.")).toBeVisible();

  await page.getByRole("navigation", { name: "Docs tree" }).getByRole("link", { name: /reading/ }).click();

  await expect(main.getByRole("heading", { name: "Reading Room" })).toBeVisible();
  await expect(page).toHaveURL(/#\/20-reading$/);
});

for (const { width, startsCollapsed, treeWidth, pagePadding } of [
  { width: 799, startsCollapsed: true, treeWidth: "220px", pagePadding: "16px" },
  { width: 800, startsCollapsed: true, treeWidth: "220px", pagePadding: "16px" },
  { width: 801, startsCollapsed: false, treeWidth: "288px", pagePadding: "88px" },
]) {
  test(`keeps the sidebar choice and sizing at ${width}px`, async ({ page }) => {
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    const tree = sidebar.getByRole("navigation", { name: "Docs tree" });
    const rail = sidebar.getByRole("navigation", { name: "Docs sections" });
    const initialNav = startsCollapsed ? rail : tree;
    const chosenNav = startsCollapsed ? tree : rail;
    const content = page.getByRole("main").locator("[data-docs-content]");

    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(initialNav).toBeVisible();
    await expect(sidebar).toHaveCSS("width", startsCollapsed ? "68px" : treeWidth);
    await expect(content).toHaveCSS("padding-left", pagePadding);

    // CSS responds to resize. The open app keeps its initial sidebar choice.
    await page.setViewportSize({ width: startsCollapsed ? 801 : 800, height: 900 });
    await expect(content).toHaveCSS("padding-left", startsCollapsed ? "88px" : "16px");
    await expect(sidebar).toHaveCSS("width", startsCollapsed ? "68px" : "220px");
    await expect(initialNav).toBeVisible();
    await page.setViewportSize({ width, height: 900 });

    // The Style button appears when the app has loaded its unlocked settings.
    await expect(page.getByRole("banner").getByRole("button", { name: "Style" })).toBeVisible();
    await sidebar.getByRole("button", { name: "Toggle sidebar" }).click();
    await expect(chosenNav).toBeVisible();
    await page.reload();
    await expect(chosenNav).toBeVisible();
    await expect(sidebar).toHaveCSS("width", startsCollapsed ? treeWidth : "68px");
  });
}

test("follows a doc link through the side peek", async ({ page }) => {
  await page.goto("/#/20-reading");
  const main = page.getByRole("main");
  await main.getByText("Field Notes", { exact: true }).click();

  const peek = page.getByRole("complementary", { name: "Doc preview" });
  await expect(peek.getByRole("heading", { name: "Field Notes" })).toBeVisible();
  await expect(peek.getByText("Lighthouse keepers log the weather at dawn.")).toBeVisible();
  // The peek opens beside the page; the reader stays on the linking doc.
  await expect(main.getByRole("heading", { name: "Reading Room" })).toBeVisible();

  await peek.getByRole("button", { name: "Open in full" }).click();

  await expect(page).toHaveURL(/#\/10-field-notes$/);
  await expect(main.getByRole("heading", { name: "Field Notes", exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Doc preview" })).toHaveCount(0);
});

test("routes by hash, and Back returns to the previous doc", async ({ page }) => {
  await page.goto("/#/30-blocks");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "Block Gallery" })).toBeVisible();

  await page.getByRole("navigation", { name: "Docs tree" }).getByRole("link", { name: /reading/ }).click();
  await expect(main.getByRole("heading", { name: "Reading Room" })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/#\/30-blocks$/);
  await expect(main.getByRole("heading", { name: "Block Gallery" })).toBeVisible();
});
