import { expect, test } from "bun:test";
import { decodeEntities } from "./decode-entities";

test("decodes one layer of common and numeric entities without interpreting the resulting markup", () => {
  expect(decodeEntities("A &amp; B &#x2192; &#67;")).toBe("A & B → C");
  expect(decodeEntities("&amp;lt; &lt;b&gt; &unknown;")).toBe("&lt; <b> &unknown;");
  expect(decodeEntities("&#0;&#xD800;&#1114112;")).toBe("���");
});
