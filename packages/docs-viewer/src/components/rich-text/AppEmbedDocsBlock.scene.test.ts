// The app embed panel, mounted in happy-dom (the root preload never loads an
// iframe's page): Stop ends the session, and a change notice for an app that
// is gone stops the embed. __tests__/app-embed-block.test.ts covers the
// states, the one live embed per window and the reload on change.
import { afterEach, describe, expect, test } from "bun:test";
import { mountView } from "../../effect-ui/testing/mount";
import type { AppEmbedHost } from "./app-embed-host";
import { AppEmbedBlock } from "./AppEmbedDocsBlock";

let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
});

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A host with one app that can go away, and its change listeners. */
const host = () => {
  let available = true;
  const listeners = new Set<() => void>();
  const value: AppEmbedHost = {
    resolve: (ref) => (available ? { src: `https://apps.test/${ref.app}/` } : null),
    subscribe: (_ref, onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
  return {
    value,
    listeners,
    removeApp: async () => {
      available = false;
      for (const listener of [...listeners]) listener();
      await flush();
    },
  };
};

const mount = async (appHost: AppEmbedHost) => {
  const mounted = await mountView((h) => AppEmbedBlock(h, { id: "a", app: "graph", title: "Map", host: appHost }));
  unmount = mounted.unmount;
  return mounted.container;
};

const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name)!;
const state = (container: HTMLElement) => container.querySelector("[data-app-embed-state]")!.getAttribute("data-app-embed-state");

describe("AppEmbedBlock", () => {
  test("scene: Stop removes the frame, drops the change listener and shows Start again", async () => {
    const appHost = host();
    const container = await mount(appHost.value);
    button(container, "Start Map").click();
    await flush();
    expect(state(container)).toBe("live");
    expect(appHost.listeners.size).toBe(1);

    button(container, "Stop").click();
    await flush();
    expect(state(container)).toBe("idle");
    expect(container.querySelector("iframe")).toBeNull();
    expect(appHost.listeners.size).toBe(0);
    expect(button(container, "Start Map")).toBeDefined();
  });

  test("scene: a change notice after the app went away stops the embed and shows it unavailable", async () => {
    const appHost = host();
    const container = await mount(appHost.value);
    button(container, "Start Map").click();
    await flush();
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      outside.focus();
      await appHost.removeApp();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
    expect(state(container)).toBe("unavailable");
    expect(container.querySelector("iframe")).toBeNull();
    expect(appHost.listeners.size).toBe(0);
  });
});
