import assert from "node:assert/strict";
import test from "node:test";

import { isEqualSecret } from "../src/lib/secret-compare";

test("isEqualSecret：相等返回 true，不同返回 false", () => {
  assert.equal(isEqualSecret("s3cret-value", "s3cret-value"), true);
  assert.equal(isEqualSecret("s3cret-value", "s3cret-valuE"), false);
  assert.equal(isEqualSecret("s3cret-value", "s3cret"), false);
});

test("isEqualSecret：两端去空白后比较", () => {
  assert.equal(isEqualSecret("  s3cret  ", "s3cret"), true);
});

test("isEqualSecret：任一侧为空都返回 false", () => {
  assert.equal(isEqualSecret(undefined, "x"), false);
  assert.equal(isEqualSecret("x", null), false);
  assert.equal(isEqualSecret("", "x"), false);
  assert.equal(isEqualSecret("x", ""), false);
  assert.equal(isEqualSecret("   ", "   "), false);
  assert.equal(isEqualSecret(undefined, undefined), false);
});

test("isEqualSecret：长度不同也走同一路径（不会因长度一目了然而提前返回）", () => {
  // 结果正确即可 —— 实现内部用 SHA-256 摘要对齐长度。
  assert.equal(isEqualSecret("a".repeat(10), "a".repeat(100)), false);
  assert.equal(isEqualSecret("a".repeat(10), "a".repeat(10)), true);
});
