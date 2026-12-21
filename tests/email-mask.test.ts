import assert from "node:assert/strict";
import test from "node:test";

import { maskEmail } from "../src/lib/email-mask";

test("maskEmail：保留首字母与域名，遮住本地部分", () => {
  assert.equal(maskEmail("zhangsan@qq.com"), "z***@qq.com");
  assert.equal(maskEmail("a@b.com"), "a***@b.com");
  assert.equal(maskEmail("USER@Example.COM"), "U***@Example.COM");
});

test("maskEmail：空值返回 null", () => {
  assert.equal(maskEmail(null), null);
  assert.equal(maskEmail(undefined), null);
  assert.equal(maskEmail(""), null);
});

test("maskEmail：不含 @ 或 @ 在开头时不泄露内容", () => {
  assert.equal(maskEmail("not-an-email"), "n***");
  assert.equal(maskEmail("@weird"), "@***");
  assert.equal(maskEmail("x"), "***");
});

test("maskEmail：结果不会再包含完整的本地部分", () => {
  const original = "verylonglocalpart@example.com";
  const masked = maskEmail(original);

  assert.ok(masked);
  assert.equal(masked?.includes("verylonglocalpart"), false);
  assert.ok(masked?.endsWith("@example.com"));
});
