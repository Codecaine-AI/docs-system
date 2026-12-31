import type { Locator } from "@playwright/test";

import { expect, test } from "./fixtures";

// Embed and full-screen viewer keeper flows (AGENTS.md product areas): each
// embed opens full screen, zooms, fits, and closes with Escape.

const VIEWERS: Array<{ embed: string; open: string; dialog: string; zoom: (dialog: Locator) => Locator; fit: string }> = [
  {
    embed: "sequence",
    open: "Open Login flow in full-screen viewer",
    dialog: "Login flow sequence viewer",
    zoom: (dialog) => dialog.getByRole("status", { name: "Zoom level" }),
    fit: "Fit",
  },
  {
    embed: "canvas",
    open: "Open One state, two readers in full-screen viewer",
    dialog: "One state, two readers canvas viewer",
    zoom: (dialog) => dialog.getByRole("button", { name: /^Zoom level/ }),
    fit: "Fit canvas",
  },
  {
    embed: "image",
    open: "Open One doc.json, two renders. in full-screen viewer",
    dialog: "One doc.json, two renders. image viewer",
    zoom: (dialog) => dialog.getByRole("status", { name: "Zoom level" }),
    fit: "Fit",
  },
];

for (const viewer of VIEWERS) {
  // Stays async: a Playwright test callback; Playwright is the runner.
  test(`opens the ${viewer.embed} embed full screen, zooms, fits, and closes with Escape`, async ({ page }) => {
    await page.goto("/#/40-embeds");
    const trigger = page.getByRole("main").getByRole("button", { name: viewer.open }).first();
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: viewer.dialog });
    await expect(dialog).toBeVisible();
    // It opens fitted to the viewport; the fitted zoom depends on the window size.
    const zoom = viewer.zoom(dialog);
    await expect(zoom).toHaveText(/^\d+%$/);
    const fitted = (await zoom.textContent())!;

    await dialog.getByRole("button", { name: "Zoom in" }).click();
    await expect(zoom).not.toHaveText(fitted);
    await dialog.getByRole("button", { name: viewer.fit, exact: true }).click();
    await expect(zoom).toHaveText(fitted);

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    if (viewer.embed !== "image") await expect(trigger).toBeFocused();
  });
}

const diagrams = VIEWERS.filter(({ embed }) => embed === "canvas" || embed === "sequence");

for (const { embed, open, dialog } of diagrams) {
  test(`the ${embed} corner appears on hover and keyboard focus and returns focus after Close`, async ({ page }) => {
    await page.goto("/#/40-embeds");
    const preview = page.getByRole("main").locator(`.docs-${embed}-preview`);
    const trigger = preview.getByRole("button", { name: open, exact: true });
    const hint = preview.locator(embed === "sequence" ? ".docs-sequence-expand" : ".docs-canvas-actions");
    await expect(hint).toHaveCSS("opacity", "0");
    await expect(hint).toHaveCSS("position", "absolute");
    await expect(preview).not.toContainText("View larger");
    if (embed === "sequence") {
      await expect(preview).not.toContainText("Login flow");
      await expect(preview).toContainText("Login page");
      await expect(preview).toContainText("Database server");
    } else {
      await expect(preview).toContainText("Direct manipulation");
      await expect(preview).toContainText("Both renders must read correctly");
    }
    await trigger.hover();
    await expect(hint).toHaveCSS("opacity", "1");
    if (embed === "canvas") {
      const corner = hint.getByRole("button", { name: "Open canvas viewer for One state, two readers" });
      await corner.click();
      await expect(page.getByRole("dialog", { name: dialog })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(corner).toBeFocused();
      await corner.blur();
    }
    await page.mouse.move(0, 0);
    await expect(hint).toHaveCSS("opacity", "0");
    await page.locator("html").evaluate(root => root.setAttribute("data-theme", "dark"));
    await page.keyboard.press("Tab");
    await trigger.focus();
    await expect(hint).toHaveCSS("opacity", "1");
    for (const key of ["Enter", "Space"]) {
      await trigger.press(key);
      const viewer = page.getByRole("dialog", { name: dialog });
      await expect(viewer).toBeVisible();
      await viewer.getByRole("button", { name: `Close ${embed} viewer` }).click();
      await expect(viewer).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
  });
}

test.describe("touch diagram previews", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("a single tap opens each diagram and Escape restores focus", async ({ page }) => {
    await page.goto("/#/40-embeds");
    for (const { open, dialog } of diagrams) {
      const trigger = page.getByRole("main").getByRole("button", { name: open, exact: true });
      await trigger.tap();
      const viewer = page.getByRole("dialog", { name: dialog });
      await expect(viewer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
  });
});

test("grain stays on the caption and off the image after scrolling and resizing", async ({ page }) => {
  await page.goto("/#/40-embeds");
  const picture = page.getByRole("main").getByAltText("A doc.json box with arrows to two renders.");
  const caption = page.locator(".docs-image-block figcaption");
  await expect(page.locator(".docs-grain-layer")).toBeAttached();
  // Make the grain visible even on white pixels, independent of theme contrast.
  await page.addStyleTag({ content: ".docs-grain-layer { opacity: 1; mix-blend-mode: normal; }" });
  await picture.evaluate((node: HTMLImageElement) => node.decode());
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1400, 1100]) {
    await page.setViewportSize({ width, height: 560 });
    await caption.scrollIntoViewIfNeeded();
    await expect(picture).toBeInViewport({ ratio: 0.9 });
    // A column can still be moving two frames after a viewport change. Take
    // both crops at the same coordinates once the image and caption settle.
    await picture.evaluate(async image => {
      const animations = [];
      for (let node: Element | null = image; node; node = node.parentElement) {
        for (const animation of node.getAnimations()) {
          if (animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime)) {
            animations.push(animation.finished);
          }
        }
      }
      await Promise.allSettled(animations);
    });
    await picture.hover({ trial: true });
    await caption.hover({ trial: true });
    for (const target of [picture, caption]) {
      // Compare the same crop with and without the overlay, away from rounded edges.
      const box = (await target.boundingBox())!;
      const clip = { x: Math.floor(box.x + box.width / 2) - 8, y: Math.floor(box.y + box.height / 2) - 4, width: 16, height: 8 };
      const textured = await page.screenshot({ clip });
      const clean = await page.screenshot({ clip, style: ".docs-grain-layer { opacity: 0 !important; }" });
      const mask = await page.locator(".docs-grain-layer").evaluate(layer => layer.getAttribute("style"));
      expect(textured.equals(clean), JSON.stringify({ width, box, clip, mask })).toBe(target === picture);
    }
  }
});
