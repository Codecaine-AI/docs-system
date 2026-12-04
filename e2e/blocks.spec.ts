import type { APIRequestContext, Locator, Page } from "@playwright/test";

import { expect, test } from "./fixtures";
import { Schema } from "effect"

// Structured block keeper flows (AGENTS.md product areas). The read flows use
// 30-blocks; each edit flow has its own doc.

const Block = Schema.Struct({
  props: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)))
})
type Block = typeof Block.Type
// Stays async: a Playwright helper that drives the page; Playwright is the runner.
async function block(request: APIRequestContext, path: string, blockId: string): Promise<Block> {
  const response = await request.get(`/api/bundle?path=${path}`);
  expect(response.ok()).toBe(true);
  return (await response.json()).doc.blocks[blockId];
}

const opsSaved = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/api/ops") && r.request().method() === "POST" && r.ok());

// Stays async: a Playwright test callback; Playwright is the runner.
test("edits a structured table cell and adds a row", async ({ page, request }) => {
  await page.goto("/#/31-table-edit");
  const table = page.getByRole("table", { name: "Keepers" });
  await expect(table.getByRole("row", { name: "North Point Ada" })).toBeVisible();

  let saved = opsSaved(page);
  await table.getByRole("textbox", { name: "Row 1, column 2" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Cora");
  await saved;
  saved = opsSaved(page);
  await page.getByRole("button", { name: "Add row" }).click();
  await saved;

  await expect(table.getByRole("row")).toHaveCount(4);
  expect((await block(request, "31-table-edit", "b-table")).props.rows).toEqual([
    ["North Point", "Cora"],
    ["Gull Rock", "Ben"],
    ["", ""],
  ]);
  await page.reload();
  await expect(page.getByRole("table", { name: "Keepers" }).getByRole("row", { name: "North Point Cora" })).toBeVisible();
});

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
async function dragAddBarInward(page: Page, bar: Locator, axis: "row" | "column") {
  const bounds = await bar.boundingBox();
  if (!bounds) throw new Error("The table add bar is not visible");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(axis === "column" ? x - 130 : x, axis === "row" ? y - 46 : y);
  await page.mouse.up();
}

// Stays async: a Playwright test callback; Playwright is the runner.
test("inward table drags remove empty tails and preserve pending edits", async ({ page }) => {
  await page.goto("/#/33-table-drag");
  const table = page.getByRole("table", { name: "Tide stations" });
  await expect(table).toBeVisible();

  for (const { axis, cellName, text } of [
    { axis: "row", cellName: "Row 2, column 1", text: "Gull Rock" },
    { axis: "column", cellName: "Row 1, column 3", text: "High tide" },
  ] as const) {
    const add = page.getByRole("button", { name: `Add ${axis}`, exact: true });
    const cell = table.getByRole("textbox", { name: cellName });

    let saved = opsSaved(page);
    await add.click();
    await saved;
    await expect(cell).toBeVisible();
    saved = opsSaved(page);
    await dragAddBarInward(page, add, axis);
    await saved;
    await expect(cell).toHaveCount(0);

    saved = opsSaved(page);
    await add.click();
    await saved;
    await cell.click();
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(60_000);
    await page.keyboard.insertText(text);
    saved = opsSaved(page);
    await dragAddBarInward(page, add, axis);
    await page.clock.resume();
    await saved;

    await page.reload();
    await expect(table.getByRole("textbox", { name: "Row 1, column 1" })).toHaveText("North Point");
    expect.soft(await cell.allTextContents(), `saved ${axis} edit`).toEqual([text]);
  }
});

// Stays async: a Playwright test callback; Playwright is the runner.
test("opens a state shape field's description", async ({ page }) => {
  await page.goto("/#/30-blocks");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "TideReading" })).toBeVisible();
  await expect(main.getByText("Station name.")).toBeHidden();

  await main.getByRole("button", { name: "station", exact: true }).click();

  await expect(main.getByText("Station name.")).toBeVisible();
  await expect(main.getByRole("button", { name: "heightMeters (optional)" })).toBeVisible();
});

// Stays async: a Playwright test callback; Playwright is the runner.
test("opens an interaction surface operation to its parameters", async ({ page }) => {
  await page.goto("/#/30-blocks");
  const main = page.getByRole("main");
  const operation = main.getByRole("group").filter({ hasText: "log.record" });
  await expect(operation).toContainText("(…) → void");
  await expect(main.getByRole("region", { name: "log.record parameters" })).toHaveCount(0);

  await operation.getByText("log.record").first().click();

  const parameters = main.getByRole("region", { name: "log.record parameters" });
  await expect(parameters.getByRole("button", { name: "reading", exact: true })).toBeVisible();
  await expect(parameters.getByText("TideReading")).toBeVisible();
  await expect(main.getByRole("region", { name: "log.record returns" }).getByRole("heading")).toHaveText(/Returns\s*void/);
});

// Stays async: a Playwright test callback; Playwright is the runner.
test("reads a file tree nested from its paths", async ({ page }) => {
  await page.goto("/#/30-blocks");
  const tree = page.getByRole("list", { name: "File tree" });

  await expect(tree.getByRole("listitem", { level: 1 })).toHaveText(/stations\/\s*One folder per station/);
  await expect(tree.getByRole("listitem", { level: 2 })).toHaveText(/north-point\.json\s*North Point readings/);
});

// Stays async: a Playwright test callback; Playwright is the runner.
test("changes a code block's language", async ({ page, request }) => {
  await page.goto("/#/32-code-edit");
  const main = page.getByRole("main");
  await expect(main.getByRole("code")).toHaveText('const tide = readTide("Gull Rock");');

  const saved = opsSaved(page);
  await main.getByRole("combobox", { name: "Code block language" }).selectOption("python");
  await saved;

  expect((await block(request, "32-code-edit", "b-code")).props.language).toBe("python");
  await page.reload();
  await expect(page.getByRole("main").getByRole("combobox", { name: "Code block language" })).toHaveValue("python");
});

// Stays async: a Playwright test callback; Playwright is the runner.
test("draws a bar chart, shows a mark's value and hides a series from the legend", async ({ page }) => {
  await page.goto("/#/30-blocks");
  const chart = page.getByRole("main").getByRole("figure", { name: "Readings per day" });
  await expect(chart).toHaveAttribute("data-chart-live", "");
  // Two layouts are drawn; a container query shows one. Read the marks the reader sees.
  const plot = chart.locator("[data-chart-plot]:visible");
  await expect(plot).toHaveCount(1);
  const marks = plot.locator(".docs-chart-mark");
  const mark = (series: string, day: string) => plot.locator(`.docs-chart-mark[data-series="${series}"][data-id="${day}"]`);

  await expect(marks).toHaveCount(6);
  await expect(plot.locator('.docs-chart-mark[data-focal="true"]')).toHaveCount(3);
  await expect(plot.locator('.docs-chart-mark[data-series="North Point"][data-focal="true"]')).toHaveCount(3);

  // Bar heights on screen follow the values: 210 and 95 readings.
  const tall = await mark("North Point", "Tue").boundingBox();
  const short = await mark("North Point", "Wed").boundingBox();
  if (!tall || !short) throw new Error("The North Point bars are not drawn");
  expect(tall.height).toBeGreaterThan(0);
  expect(Math.abs(short.height - (tall.height * 95) / 210)).toBeLessThanOrEqual(1);

  await mark("Gull Rock", "Tue").hover();
  const tip = chart.locator("[data-chart-tip]");
  await expect(tip.locator("[data-chart-tip-value]")).toHaveText("Gull Rock, 30");

  const gullRock = chart.getByRole("button", { name: "Gull Rock" });
  await expect(gullRock).toHaveAttribute("aria-pressed", "true");
  await gullRock.click();

  await expect(gullRock).toHaveAttribute("aria-pressed", "false");
  await expect(plot.locator(".docs-chart-mark:visible")).toHaveCount(3);
  await expect(plot.locator('.docs-chart-mark[data-series="Gull Rock"]:visible')).toHaveCount(0);
  await expect(tip).toHaveCount(0);
});
