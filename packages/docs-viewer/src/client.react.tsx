"use client";

import { createContext, useContext, type ComponentType, type ReactNode } from "react";
export type { CanvasEmbedProps, SequenceEmbedProps } from "./client";
import type { CanvasEmbedProps, DocsClient, SequenceEmbedProps } from "./client";

/**
 * The React host seam of docs-viewer: a React host wires its DocsClient and
 * its canvas and sequence embed components through `DocsClientProvider`. It
 * stays while React hosts remain (DocEditor and the React read-renderer entry,
 * render/doc-block-entry.react.tsx). An Effect UI host provides `DocsBackend`
 * (client.tsx) instead.
 */

export type CanvasEmbedComponent = ComponentType<CanvasEmbedProps>;
export type SequenceEmbedComponent = ComponentType<SequenceEmbedProps>;

type DocsIntegrationContextValue = {
  client: DocsClient | null;
  canvasEmbed: CanvasEmbedComponent | null;
  sequenceEmbed: SequenceEmbedComponent | null;
};

const DocsIntegrationContext = createContext<DocsIntegrationContextValue>({
  client: null,
  canvasEmbed: null,
  sequenceEmbed: null,
});

export function DocsClientProvider({
  client,
  canvasEmbed,
  sequenceEmbed,
  children,
}: {
  client?: DocsClient | null;
  canvasEmbed?: CanvasEmbedComponent | null;
  sequenceEmbed?: SequenceEmbedComponent | null;
  children: ReactNode;
}) {
  return (
    <DocsIntegrationContext.Provider
      value={{
        client: client ?? null,
        canvasEmbed: canvasEmbed ?? null,
        sequenceEmbed: sequenceEmbed ?? null,
      }}
    >
      {children}
    </DocsIntegrationContext.Provider>
  );
}

/** The host-provided DocsClient, or null when rendering fully standalone. */
export function useDocsClient(): DocsClient | null {
  return useContext(DocsIntegrationContext).client;
}

/** The host-provided canvas embed component, or null (fallback card renders). */
export function useCanvasEmbed(): CanvasEmbedComponent | null {
  return useContext(DocsIntegrationContext).canvasEmbed;
}

/** The host-provided sequence embed component, or null (fallback card renders). */
export function useSequenceEmbed(): SequenceEmbedComponent | null {
  return useContext(DocsIntegrationContext).sequenceEmbed;
}
