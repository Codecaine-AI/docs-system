import { describe, expect, test } from "bun:test";
import * as canvasEditorNodes from "../components/canvas/editor-nodes";
import * as codeEditorNodes from "../components/code/editor-nodes";
import * as fileTreeEditorNodes from "../components/file-tree/editor-nodes";
import * as interactionSurfaceEditorNodes from "../components/interaction-surface/editor-nodes";
import * as richTextEditorNodes from "../components/rich-text/editor-nodes";
import * as sequenceEditorNodes from "../components/sequence/editor-nodes";
import * as stateShapeEditorNodes from "../components/state-shape/editor-nodes";
import * as structuredTableEditorNodes from "../components/structured-table/editor-nodes";
import * as processOutlineEditorNodes from "../components/process-outline/editor-nodes";
import * as stackEditorNodes from "../components/stack/editor-nodes";
import * as callStackEditorNodes from "../components/call-stack/editor-nodes";
import * as componentTreeEditorNodes from "../components/component-tree/editor-nodes";
import * as pseudocodeEditorNodes from "../components/pseudocode/editor-nodes";
import * as fileExplorerEditorNodes from "../components/file-explorer/editor-nodes";
import * as chartEditorNodes from "../components/chart/editor-nodes";
import * as workflowTreeEditorNodes from "../components/workflow-tree/editor-nodes";
import { BLOCK_TYPE_TO_NODE_TYPE, NODE_TYPE_TO_BLOCK_TYPE } from "../editor/core/schema";

const componentNodeModules = [
  richTextEditorNodes,
  codeEditorNodes,
  fileTreeEditorNodes,
  structuredTableEditorNodes,
  interactionSurfaceEditorNodes,
  stateShapeEditorNodes,
  canvasEditorNodes,
  sequenceEditorNodes,
  processOutlineEditorNodes,
  stackEditorNodes,
  callStackEditorNodes,
  componentTreeEditorNodes,
  pseudocodeEditorNodes,
  fileExplorerEditorNodes,
  chartEditorNodes,
  workflowTreeEditorNodes,
];

describe("component editor nodes", () => {
  test("the central node-type maps exactly match all per-component exports", () => {
    const componentNodes = componentNodeModules.flatMap((module) => Object.values(module));
    const componentNodeTypes = componentNodes.map((node) => node.name);

    expect(new Set(componentNodeTypes).size).toBe(componentNodeTypes.length);
    expect(Object.keys(NODE_TYPE_TO_BLOCK_TYPE).sort()).toEqual(
      [...componentNodeTypes].sort(),
    );
    expect(BLOCK_TYPE_TO_NODE_TYPE).toEqual({
      paragraph: "docParagraph",
      heading: "docHeading",
      "list-item": "docListItem",
      code: "docCodeBlock",
      callout: "docCallout",
      divider: "docDivider",
      image: "docImage",
      "image-grid": "docImageGrid",
      video: "docVideo",
      html: "docHtml",
      "app-embed": "docAppEmbed",
      canvas: "docCanvas",
      sequence: "docSequence",
      "file-tree": "docFileTree",
      "structured-table": "docStructuredTable",
      "interaction-surface": "docInteractionSurface",
      "state-shape": "docStateShape",
      "process-outline": "docProcessOutline",
      stack: "docStack",
      "call-stack": "docCallStack",
      "component-tree": "docComponentTree",
      "pseudocode": "docPseudocode",
      "file-explorer": "docFileExplorer",
      chart: "docChart",
      "workflow-tree": "docWorkflowTree",
    });

    for (const node of componentNodes) {
      const blockType = NODE_TYPE_TO_BLOCK_TYPE[node.name];
      expect(blockType).toBeDefined();
      expect(BLOCK_TYPE_TO_NODE_TYPE[blockType!]).toBe(node.name);
    }
  });
});
