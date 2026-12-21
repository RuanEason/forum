import assert from "node:assert/strict";
import test from "node:test";

import {
  RESERVED_USERNAMES,
  USERNAME_MAX_LENGTH,
  buildUsernameCandidates,
  deriveFallbackUsername,
  deriveUsernameFromEmail,
  isReservedUsername,
  normalizeUsername,
  sanitizeUsernameCandidate,
  validateUsername,
} from "../src/lib/username";

test("合法登录名通过校验并归一化为小写", () => {
  for (const [input, expected] of [
    ["alice", "alice"],
    ["  Alice  ", "alice"],
    ["alice_01", "alice_01"],
    ["_hidden", "_hidden"],
    ["a-b-c", "a-b-c"],
    ["zhang_san-2026", "zhang_san-2026"],
  ] as const) {
    const result = validateUsername(input);
    assert.equal(result.ok, true, `应通过校验：${input}`);
    if (result.ok) {
      assert.equal(result.username, expected);
    }
  }
});

test("过短、过长、空值与非字符串被拒绝", () => {
  assert.equal(validateUsername("ab").ok, false);
  assert.equal(validateUsername("").ok, false);
  assert.equal(validateUsername("   ").ok, false);
  assert.equal(validateUsername(null).ok, false);
  assert.equal(validateUsername(undefined).ok, false);
  assert.equal(validateUsername(12345).ok, false);

  const tooLong = "a".repeat(USERNAME_MAX_LENGTH + 1);
  const longResult = validateUsername(tooLong);
  assert.equal(longResult.ok, false);
  if (!longResult.ok) {
    assert.equal(longResult.reason, "TOO_LONG");
  }

  assert.equal(validateUsername("a".repeat(USERNAME_MAX_LENGTH)).ok, true);
});

test("非法字符与非法起始字符被拒绝", () => {
  for (const input of ["1alice", "-alice", "alice!", "al ice", "张三", "alice@example", "alice.", ".alice"]) {
    const result = validateUsername(input);
    assert.equal(result.ok, false, `应被拒绝：${input}`);
    if (!result.ok) {
      assert.ok(
        result.reason === "INVALID_FORMAT" || result.reason === "TOO_SHORT",
        `非预期拒绝原因 ${result.reason}：${input}`,
      );
    }
  }
});

test("保留登录名被拒绝且判定不区分大小写", () => {
  const result = validateUsername("ADMIN");
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "RESERVED");
    assert.ok(result.message.includes("保留"));
  }

  assert.equal(isReservedUsername("Admin"), true);
  assert.equal(isReservedUsername("  root  "), true);
  assert.equal(isReservedUsername("alice"), false);
});

test("保留名单中的每一项都能通过格式校验，确保名单本身有效", () => {
  for (const reserved of RESERVED_USERNAMES) {
    assert.equal(
      reserved,
      normalizeUsername(reserved),
      `保留名必须是小写形式：${reserved}`,
    );
    assert.ok(reserved.length >= 3, `保留名过短，无法触发保留判定：${reserved}`);
  }
});

test("normalizeUsername 只做去空白与小写，不改写字符", () => {
  assert.equal(normalizeUsername("  Alice  "), "alice");
  assert.equal(normalizeUsername("Zhang San"), "zhang san");
  assert.equal(normalizeUsername(""), "");
});

test("sanitizeUsernameCandidate 清洗出可用的候选", () => {
  assert.equal(sanitizeUsernameCandidate("Zhang San"), "zhang_san");
  assert.equal(sanitizeUsernameCandidate("alice!!!"), "alice");
  assert.equal(sanitizeUsernameCandidate("__alice__"), "alice");
  assert.equal(sanitizeUsernameCandidate("3630987098"), "u3630987098");
  assert.equal(sanitizeUsernameCandidate("a"), "");
  assert.equal(sanitizeUsernameCandidate("!!!"), "");
  assert.equal(sanitizeUsernameCandidate(""), "");
});

test("sanitizeUsernameCandidate 的结果始终满足长度与格式约束", () => {
  const samples = [
    "Zhang San",
    "3630987098",
    "a".repeat(80),
    "user.name+tag@example.com",
    "🎉🎉🎉",
    "___",
    "9",
    "0start",
  ];

  for (const sample of samples) {
    const candidate = sanitizeUsernameCandidate(sample);
    if (candidate === "") {
      continue;
    }

    assert.ok(candidate.length >= 3, `候选过短：${sample} -> ${candidate}`);
    assert.ok(candidate.length <= USERNAME_MAX_LENGTH, `候选过长：${sample} -> ${candidate}`);
    assert.match(candidate, /^[a-z_]/, `候选起始字符非法：${sample} -> ${candidate}`);
    assert.match(candidate, /^[a-z0-9_-]+$/, `候选含非法字符：${sample} -> ${candidate}`);
  }
});

test("deriveUsernameFromEmail 从邮箱前缀派生", () => {
  assert.equal(deriveUsernameFromEmail("alice@example.com"), "alice");
  assert.equal(deriveUsernameFromEmail("Zhang.San@example.com"), "zhang_san");
  assert.equal(deriveUsernameFromEmail("a@example.com"), "");
  assert.equal(deriveUsernameFromEmail(null), "");
  assert.equal(deriveUsernameFromEmail(undefined), "");
  assert.equal(deriveUsernameFromEmail(""), "");
});

test("deriveFallbackUsername 生成稳定的兜底名", () => {
  assert.equal(deriveFallbackUsername(1000), "user1000");
  assert.equal(deriveFallbackUsername(42), "user42");
});

test("buildUsernameCandidates 按序生成不重复且合法的候选", () => {
  const candidates = buildUsernameCandidates("alice", 6);

  assert.deepEqual(candidates, ["alice", "alice2", "alice3", "alice4", "alice5", "alice6"]);

  const longBase = "a".repeat(USERNAME_MAX_LENGTH);
  const longCandidates = buildUsernameCandidates(longBase, 12);

  assert.equal(new Set(longCandidates).size, longCandidates.length, "候选出现重复");

  for (const candidate of longCandidates) {
    assert.ok(candidate.length <= USERNAME_MAX_LENGTH, `候选过长：${candidate}`);
    assert.ok(candidate.length >= 3, `候选过短：${candidate}`);
    assert.match(candidate, /^[a-z_][a-z0-9_-]*$/);
  }
});

test("buildUsernameCandidates 对空基础值返回空数组", () => {
  assert.deepEqual(buildUsernameCandidates(""), []);
});

test("buildUsernameCandidates 严格遵守 limit", () => {
  const candidates = buildUsernameCandidates("alice", 3);
  assert.equal(candidates.length, 3);
});
