import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { isValidEmail, verifyEmailCode } from "@/lib/emailVerification";
import { validateUsername } from "@/lib/username";
import { provisionNewUser } from "@/lib/user-provisioning";

type RegisterBody = {
  email?: unknown;
  password?: unknown;
  code?: unknown;
  username?: unknown;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as RegisterBody;
    const rawEmail = body.email;
    const rawPassword = body.password;
    const rawCode = body.code;
    const rawUsername = body.username;

    if (typeof rawEmail !== "string" || typeof rawPassword !== "string" || typeof rawCode !== "string") {
      return NextResponse.json({ error: "邮箱、密码和验证码均为必填项" }, { status: 400 });
    }

    const email = normalizeEmail(rawEmail);
    const password = rawPassword.trim();
    const code = rawCode.trim();

    if (!email || !password || !code) {
      return NextResponse.json({ error: "邮箱、密码和验证码均为必填项" }, { status: 400 });
    }

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json({ error: "密码至少需要6个字符" }, { status: 400 });
    }

    if (!/^\d{6}$/.test(code)) {
      return NextResponse.json({ error: "验证码格式不正确" }, { status: 400 });
    }

    const verifyResult = await verifyEmailCode(email, code);
    if (!verifyResult.ok) {
      if (verifyResult.reason === "NOT_FOUND") {
        return NextResponse.json({ error: "验证码不存在或已过期" }, { status: 400 });
      }

      if (verifyResult.reason === "ATTEMPTS_EXCEEDED") {
        return NextResponse.json({ error: "验证码错误次数过多，请重新获取" }, { status: 400 });
      }

      return NextResponse.json({ error: "验证码错误" }, { status: 400 });
    }

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email }
    });

    if (existingUser) {
      return NextResponse.json({ error: "User already exists" }, { status: 400 });
    }

    // 登录名（可选）：不填则从邮箱前缀自动派生。填了就必须合法且未被占用。
    let preferredUsername: string | null = null;

    if (rawUsername !== undefined && rawUsername !== null && String(rawUsername).trim() !== "") {
      if (typeof rawUsername !== "string") {
        return NextResponse.json({ error: "登录名格式不正确" }, { status: 400 });
      }

      const usernameCheck = validateUsername(rawUsername);
      if (!usernameCheck.ok) {
        return NextResponse.json({ error: usernameCheck.message }, { status: 400 });
      }

      const usernameTaken = await prisma.user.findUnique({
        where: { username: usernameCheck.username },
        select: { id: true },
      });

      if (usernameTaken) {
        return NextResponse.json({ error: "该登录名已被使用，请换一个" }, { status: 409 });
      }

      preferredUsername = usernameCheck.username;
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create user + 分配 uid / username / 默认用户组（同一事务）
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          password: hashedPassword,
        }
      });

      const provisioned = await provisionNewUser(tx, {
        userId: user.id,
        email,
        name: null,
        preferredUsername,
      });

      return { user, provisioned };
    });

    return NextResponse.json(
      {
        message: "User created successfully",
        userId: created.user.id,
        username: created.provisioned.username,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
