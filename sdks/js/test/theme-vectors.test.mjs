import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  deriveThemeRadii,
  normalizeThemeSpecTokens,
  resolveThemeTokens,
} from "../dist/theme/index.js";

const vectorsPath = fileURLToPath(new URL("../../../spec/theme/v1/vectors.json", import.meta.url));
const vectors = JSON.parse(readFileSync(vectorsPath, "utf8"));

test("ThemeSpec v1 跨端契约向量", () => {
  assert.equal(vectors.schemaVersion, 1);
  assert.ok(Array.isArray(vectors.vectors) && vectors.vectors.length > 0);
  for (const vector of vectors.vectors) {
    if (vector.kind === "normalize") {
      assert.deepEqual(normalizeThemeSpecTokens(vector.input), vector.expected, `vector ${vector.id}`);
    } else if (vector.kind === "resolve") {
      const actual = resolveThemeTokens(vector.input);
      const picked = {
        preset: actual.preset,
        isDark: actual.isDark,
        colors: actual.colors,
        radius: actual.radius,
        font: actual.font,
        density: actual.density,
        shadow: actual.shadow,
        layout: actual.layout,
      };
      assert.deepEqual(picked, vector.expected, `vector ${vector.id}`);
    } else if (vector.kind === "derive-radii") {
      assert.deepEqual(deriveThemeRadii(vector.input), vector.expected, `vector ${vector.id}`);
    } else {
      assert.fail(`unknown vector kind ${vector.kind}`);
    }
  }
});
