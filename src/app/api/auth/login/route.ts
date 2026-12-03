import { loginUser } from "@/server/auth/service";
import { assertMutationOrigin, json, requestIp, withErrors } from "@/server/http";
import { homeForRole } from "@/server/exam-rules";
import { prisma } from "@/server/db";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SESSION_TTL_SECONDS = 60 * 60 * 3;

export async function POST(req: Request) {
  return withErrors(async () => {
    assertMutationOrigin(req);
    const payload: unknown = await req.json().catch(() => null);
    const ipAddress = requestIp(req);
    const userAgent = req.headers.get("user-agent");

    console.log("[LOGIN] Attempt from IP:", ipAddress, "Payload:", payload);

    let result;
    let success = false;
    try {
      result = await loginUser(payload, ipAddress);
      success = true;
      console.log("[LOGIN] Success - User:", result.name, "Role:", result.role, "IP:", ipAddress);
    } catch (error) {
      console.log("[LOGIN] Failed - IP:", ipAddress, "Error:", error);
      throw error;
    } finally {
      // Log login attempt regardless of success/failure
      if (result?.userId) {
        try {
          await prisma.loginLog.create({
            data: {
              userId: result.userId,
              ipAddress,
              userAgent,
              success,
            },
          });
        } catch (logError) {
          console.error("[LOGIN] Failed to log login attempt:", logError);
        }
      }
    }

    const useSecure = process.env.COOKIE_SECURE === "true" || (process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false");

    const response = NextResponse.json(
      { ok: true, redirect: homeForRole(result.role), name: result.name },
      { status: 200 }
    );

    response.cookies.set("sid", result.sid, {
      httpOnly: true,
      sameSite: "lax",
      secure: useSecure,
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });

    return response;
  });
}
