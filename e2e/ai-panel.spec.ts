import type { APIRequestContext, Page } from "@playwright/test";

import { expect, test } from "./fixtures";

// AI panel and annotation keeper flows (AGENTS.md product areas). Each case
// works on its own fixture doc.

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
async function bundle(request: APIRequestContext, path: string) {
  const response = await request.get(`/api/bundle?path=${path}`);
  expect(response.ok()).toBe(true);
  return response.json() as Promise<{ doc_hash: string; doc: { blocks: Record<string, { text?: { insert: string }[] }> } }>;
}

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
const paragraphText = async (request: APIRequestContext, path: string) =>
  ((await bundle(request, path)).doc.blocks["b-1"]?.text ?? []).map((span) => span.insert).join("");

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
/** Opens the doc with the AI panel showing (the Style rail closed, so the page keeps its width). */
async function openWithAiPanel(page: Page, path: string, paragraph: string) {
  await page.goto(`/#/${path}`);
  await expect(page.getByRole("main").getByText(paragraph, { exact: true })).toBeVisible();
  const closeStyle = page.getByRole("button", { name: "Close Style" });
  if (await closeStyle.isVisible()) await closeStyle.click();
  await page.getByRole("button", { name: "Show AI panel" }).click();
  const panel = page.getByRole("complementary", { name: "AI workspace" });
  await expect(panel).toBeVisible();
  return panel;
}

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
/** An agent stages a proposal that rewrites the doc's paragraph. */
async function stageProposal(request: APIRequestContext, path: string, summary: string, text: string) {
  const { doc_hash } = await bundle(request, path);
  const response = await request.post("/api/proposals", {
    data: { path, expected_hash: doc_hash, summary, ops: [{ type: "updateBlock", blockId: "b-1", text: [{ insert: text }] }] },
  });
  expect(response.status()).toBe(201);
}

// Stays async: a Playwright test callback; Playwright is the runner.
test("shows the AI panel and queues a note on a block", async ({ page, request }) => {
  const panel = await openWithAiPanel(page, "60-annotate", "The fog horn sounds twice an hour.");
  await expect(panel.getByRole("button", { name: "Open (0)" })).toBeVisible();

  await page.getByRole("main").getByText("The fog horn sounds twice an hour.").click();
  await page.getByRole("textbox", { name: "What should change here?" }).fill("Say which horn.");
  await page.getByRole("button", { name: "Queue" }).click();

  await expect(panel.getByRole("button", { name: "Open (1)" })).toBeVisible();
  await expect(panel.getByText("Say which horn.")).toBeVisible();
  const annotations = await (await request.get("/api/annotations?path=60-annotate")).json();
  expect(annotations.annotations.annotations).toMatchObject([
    { body: "Say which horn.", intent: "agent-request", status: "open", target: { kind: "block", blockId: "b-1" } },
  ]);
});

for (const { blockId, alt, action, key } of [
  { blockId: "picture", alt: "Sea and sky", action: "click", key: "Enter" },
  { blockId: "grid", alt: "Right horizon", action: "tap", key: "Space" },
] as const) {
  test.describe(`uncaptioned image annotations by ${action}`, () => {
    test.use({ hasTouch: action === "tap" });

    test(`the ${blockId} pins a note while its corner opens the viewer`, async ({ page, request }) => {
      const path = "65-annotate-images";
      const panel = await openWithAiPanel(page, path, "Compare the horizons.");
      if (action === "tap") await page.locator("html").evaluate(root => root.setAttribute("data-theme", "dark"));
      const note = page.getByRole("textbox", { name: "What should change here?" });
      const viewer = page.getByRole("dialog", { name: /image viewer$/ });
      const frame = page.locator(".docs-media-panel").filter({ has: page.getByAltText(alt) });
      await expect(frame.locator("img")).toHaveJSProperty("naturalWidth", 400);
      await frame[action]();
      await expect(note).toBeVisible();
      await expect(viewer).toHaveCount(0);
      const body = `Raise the horizon in the ${blockId}.`;
      await note.fill(body);
      const trigger = frame.getByRole("button");
      await trigger.press(key);
      await expect(viewer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(note).toHaveValue(body);
      await page.getByRole("button", { name: "Queue" }).click();
      await expect(panel.getByText(body)).toBeVisible();
      const saved = await (await request.get(`/api/annotations?path=${path}`)).json();
      expect(saved.annotations.annotations).toContainEqual(expect.objectContaining({
        body, target: expect.objectContaining({ kind: "block", blockId }),
      }));

      const corner = frame.locator(".docs-image-expand-hint");
      if (action === "click") await frame.hover();
      await expect(corner).toHaveCSS("opacity", "1");
      await corner[action]();
      await expect(viewer).toHaveAccessibleName(`${alt} image viewer`);
      await expect(note).toHaveCount(0);
      await viewer.getByRole("button", { name: "Close image viewer" }).click();
      await expect(trigger).toBeFocused();
      await trigger.press(key);
      await expect(viewer).toBeVisible();
      await expect(note).toHaveCount(0);
      await viewer.getByRole("button", { name: "Close image viewer" }).click();
      await expect(viewer).toHaveCount(0);

      await page.getByRole("button", { name: "Hide AI panel" }).click();
      await page.getByRole("main").getByAltText(alt)[action]();
      await expect(viewer).toHaveAccessibleName(`${alt} image viewer`);
      await viewer.getByRole("button", { name: "Close image viewer" }).click();
      await expect(viewer).toHaveCount(0);
      await trigger.press(key);
      await expect(viewer).toHaveAccessibleName(`${alt} image viewer`);
    });
  });
}

// Stays async: a Playwright test callback; Playwright is the runner.
test("accepts a staged proposal into the doc", async ({ page, request }) => {
  await openWithAiPanel(page, "61-proposal-accept", "Someone keeps the lamp.");
  await stageProposal(request, "61-proposal-accept", "Name the keeper", "Ada keeps the lamp.");

  const main = page.getByRole("main");
  await expect(main.getByText("Name the keeper")).toBeVisible();
  const accepted = page.waitForResponse((r) => /\/api\/proposals\/[^/]+\/accept$/.test(r.url()) && r.ok());
  await main.getByRole("button", { name: "Accept A1" }).click();
  await accepted;

  await expect(main.getByText("Ada keeps the lamp.")).toBeVisible();
  await expect(main.getByText("Someone keeps the lamp.")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Accept A1" })).toHaveCount(0);
  expect(await paragraphText(request, "61-proposal-accept")).toBe("Ada keeps the lamp.");
});

// Stays async: a Playwright test callback; Playwright is the runner.
test("rejects a staged proposal and keeps the doc", async ({ page, request }) => {
  await openWithAiPanel(page, "62-proposal-reject", "The bell rings at noon.");
  await stageProposal(request, "62-proposal-reject", "Move the bell", "The bell rings at dusk.");

  const main = page.getByRole("main");
  await expect(main.getByText("Move the bell")).toBeVisible();
  // Reject offers feedback for the agent; a proposal with no request behind it is discarded.
  await main.getByRole("button", { name: "Reject A1" }).click();
  const rejected = page.waitForResponse((r) => /\/api\/proposals\/[^/]+\/reject$/.test(r.url()) && r.ok());
  await main.getByRole("button", { name: "Discard" }).click();
  await rejected;

  await expect(main.getByText("Move the bell")).toHaveCount(0);
  await expect(main.getByText("The bell rings at dusk.")).toHaveCount(0);
  await expect(main.getByText("The bell rings at noon.")).toBeVisible();
  expect(await paragraphText(request, "62-proposal-reject")).toBe("The bell rings at noon.");
});

// Stays async: a Playwright test callback; Playwright is the runner.
test("shows every review bar when proposal ranges overlap", async ({ page, request }) => {
  const path = "63-proposal-overlap";
  const savedHash = (await bundle(request, path)).doc_hash;
  const proposals = [
    { summary: "Name the keeper and check the glass", blocks: ["b-1", "b-2"] },
    { summary: "Explain how to check the glass and trim the wick", blocks: ["b-2", "b-3"] },
    { summary: "Describe the keeper", blocks: ["b-1"] },
    { summary: "Check the latch", blocks: ["b-4"] },
  ];
  for (const { summary, blocks } of proposals) {
    const result = await request.post("/api/proposals", {
      data: {
        path, expected_hash: savedHash, summary,
        ops: blocks.map((blockId) => ({ type: "updateBlock", blockId, text: [{ insert: `${summary} (${blockId}).` }] })),
      },
    });
    expect(result.status()).toBe(201);
  }
  const listed = await request.get(`/api/proposals?path=${path}`);
  expect(listed.ok()).toBe(true);
  expect((await listed.json()).proposals).toEqual(expect.arrayContaining(
    proposals.map(({ summary }) => expect.objectContaining({ summary, status: "staged", stale: false })),
  ));

  await openWithAiPanel(page, path, "Someone keeps the lamp.");
  const main = page.getByRole("main");
  for (const { summary } of [proposals[0]!, proposals[2]!, proposals[3]!, proposals[1]!]) {
    const bar = main.locator("[data-docs-lab-proposal-bar]").filter({ hasText: summary });
    await expect(bar.getByRole("button", { name: /^Accept / })).toBeEnabled();
    await expect(bar.getByRole("button", { name: /^Reject / })).toBeEnabled();
  }
});

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
async function fileRevisionRequest(request: APIRequestContext, path: string) {
  const response = await request.post("/api/annotations", {
    data: {
      path, target: { kind: "block", blockId: "b-1" },
      body: "Clarify the bell schedule.", intent: "agent-request", author: "you",
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).annotation.id as string;
}

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
async function stageRevision(
  request: APIRequestContext, path: string, annotationId: string, blockId: string, summary: string,
) {
  const { doc_hash } = await bundle(request, path);
  const response = await request.post("/api/proposals", {
    data: {
      path, annotation_id: annotationId, expected_hash: doc_hash, summary,
      ops: [{ type: "updateBlock", blockId, text: [{ insert: `${summary}.` }] }],
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).proposal.id as string;
}

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
async function proposalStatuses(request: APIRequestContext, path: string) {
  const response = await request.get(`/api/proposals?path=${path}`);
  expect(response.ok()).toBe(true);
  const { proposals } = await response.json() as { proposals: { id: string; status: string }[] };
  return Object.fromEntries(proposals.map(({ id, status }) => [id, status]));
}

// Stays async: a Playwright helper that drives the page; Playwright is the runner.
async function annotationReplies(request: APIRequestContext, path: string, annotationId: string) {
  const response = await request.get(`/api/annotations?path=${path}`);
  expect(response.ok()).toBe(true);
  const { annotations } = await response.json() as {
    annotations: { annotations: { id: string; status: string; replies?: { body: string }[] }[] };
  };
  const annotation = annotations.annotations.find(({ id }) => id === annotationId);
  expect(annotation?.status).toBe("open");
  return annotation?.replies?.map(({ body }) => body) ?? [];
}

// Stays async: a Playwright test callback; Playwright is the runner.
test("sends revision feedback for the proposal reviewed on a shared request", async ({ page, request }) => {
  const path = "64-proposal-feedback-target";
  const annotationId = await fileRevisionRequest(request, path);
  const first = await stageRevision(request, path, annotationId, "b-1", "Set the bell to eleven");
  const second = await stageRevision(request, path, annotationId, "b-2", "Move the bell to the pier");

  await openWithAiPanel(page, path, "The bell rings at noon.");
  const bars = page.getByRole("main").locator("[data-docs-lab-proposal-bar]");
  await expect(bars.filter({ hasText: "Set the bell to eleven" })).toBeVisible();
  const reviewed = bars.filter({ hasText: "Move the bell to the pier" });
  await reviewed.getByRole("button", { name: /^Reject / }).click();
  const feedback = "Keep the bell at the dock.";
  await reviewed.getByRole("textbox", { name: /^Feedback for / }).fill(feedback);
  const submitted = page.waitForResponse((response) =>
    response.ok() && /\/(replies|reject)$/.test(response.url()) &&
    response.request().postData()?.includes(feedback) === true,
  );
  await reviewed.getByRole("button", { name: "Request changes" }).click();
  await submitted;

  expect(await annotationReplies(request, path, annotationId)).toEqual([feedback]);
  expect(await proposalStatuses(request, path)).toEqual({ [first]: "staged", [second]: "rejected" });
  await expect(bars.filter({ hasText: "Set the bell to eleven" })).toBeVisible();
  await expect(reviewed).toHaveCount(0);
});
