import assert from "node:assert/strict";
import test from "node:test";

import {
  canUserWrite,
  describeBanState,
  isUserBanned,
  isUserMuted,
} from "../src/lib/ban";

const NOW = new Date("2026-12-21T00:00:00.000Z");
const PAST = new Date("2026-01-01T00:00:00.000Z");
const FUTURE = new Date("2027-01-01T00:00:00.000Z");

test("未封禁用户在任何时刻都不算被封禁", () => {
  assert.equal(isUserBanned({ banned: false }, NOW), false);
  assert.equal(isUserBanned({ banned: false, bannedUntil: FUTURE }, NOW), false);
  assert.equal(isUserBanned({ banned: false, bannedUntil: PAST }, NOW), false);
});

test("永久封禁始终生效", () => {
  assert.equal(isUserBanned({ banned: true, bannedUntil: null }, NOW), true);
  assert.equal(isUserBanned({ banned: true }, NOW), true);
  assert.equal(isUserBanned({ banned: true, bannedUntil: FUTURE }, NOW), true);
});

test("限时封禁到期后自动失效", () => {
  assert.equal(isUserBanned({ banned: true, bannedUntil: FUTURE }, NOW), true);
  assert.equal(isUserBanned({ banned: true, bannedUntil: PAST }, NOW), false);
});

test("封禁到期时刻本身视为已解封", () => {
  assert.equal(isUserBanned({ banned: true, bannedUntil: NOW }, NOW), false);
});

test("禁言按到期时间判定且不影响未禁言用户", () => {
  assert.equal(isUserMuted({ banned: false, mutedUntil: null }, NOW), false);
  assert.equal(isUserMuted({ banned: false, mutedUntil: PAST }, NOW), false);
  assert.equal(isUserMuted({ banned: false, mutedUntil: FUTURE }, NOW), true);
  assert.equal(isUserMuted({ banned: false, mutedUntil: NOW }, NOW), false);
});

test("describeBanState 汇总封禁、禁言与过期状态", () => {
  const permanent = describeBanState(
    { banned: true, bannedUntil: null, banReason: "恶意刷屏" },
    NOW,
  );
  assert.equal(permanent.banned, true);
  assert.equal(permanent.permanent, true);
  assert.equal(permanent.muted, false);
  assert.equal(permanent.banExpired, false);
  assert.equal(permanent.reason, "恶意刷屏");
  assert.equal(permanent.bannedUntil, null);

  const expired = describeBanState({ banned: true, bannedUntil: PAST }, NOW);
  assert.equal(expired.banned, false);
  assert.equal(expired.permanent, false);
  assert.equal(expired.banExpired, true);

  const muted = describeBanState({ banned: false, mutedUntil: FUTURE }, NOW);
  assert.equal(muted.muted, true);
  assert.equal(muted.muteExpired, false);

  const muteExpired = describeBanState({ banned: false, mutedUntil: PAST }, NOW);
  assert.equal(muteExpired.muted, false);
  assert.equal(muteExpired.muteExpired, true);

  const clean = describeBanState({ banned: false, mutedUntil: null }, NOW);
  assert.equal(clean.banned, false);
  assert.equal(clean.muted, false);
  assert.equal(clean.banExpired, false);
  assert.equal(clean.muteExpired, false);
  assert.equal(clean.reason, null);
});

test("canUserWrite 要求既未封禁也未禁言", () => {
  assert.equal(canUserWrite({ banned: false, mutedUntil: null }, NOW), true);
  assert.equal(canUserWrite({ banned: false, mutedUntil: FUTURE }, NOW), false);
  assert.equal(canUserWrite({ banned: true, bannedUntil: null }, NOW), false);
  assert.equal(canUserWrite({ banned: true, bannedUntil: PAST }, NOW), true);
  assert.equal(
    canUserWrite({ banned: true, bannedUntil: PAST, mutedUntil: FUTURE }, NOW),
    false,
  );
});
