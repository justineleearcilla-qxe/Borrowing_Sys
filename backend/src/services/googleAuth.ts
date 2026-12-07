import { Prisma, type User } from "@prisma/client";
import { OAuth2Client, type TokenPayload } from "google-auth-library";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { ApiError } from "../utils/http";

const googleClient = new OAuth2Client();

export interface GoogleIdentity {
  subject: string;
  email: string;
  name: string;
}

export interface GoogleTokenClaims {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  hd?: string;
  name?: string;
}

export function normalizeGoogleIdentity(
  payload: GoogleTokenClaims | undefined,
): GoogleIdentity {
  const email = payload?.email?.trim().toLowerCase();
  const suffix = env.SCHOOL_EMAIL_DOMAIN.toLowerCase();
  const hostedDomain = env.GOOGLE_HOSTED_DOMAIN.toLowerCase();

  if (
    !payload?.sub ||
    !email ||
    payload.email_verified !== true ||
    !suffix.startsWith("@") ||
    !email.endsWith(suffix) ||
    !hostedDomain ||
    payload.hd?.toLowerCase() !== hostedDomain
  ) {
    throw new ApiError(
      403,
      `Sign in with a verified Google Workspace account from ${env.SCHOOL_EMAIL_DOMAIN}.`,
    );
  }

  return {
    subject: payload.sub,
    email,
    name: payload.name?.trim().slice(0, 120) || email.split("@")[0],
  };
}

export async function verifyGoogleCredential(
  credential: string,
): Promise<GoogleIdentity> {
  if (
    !env.GOOGLE_CLIENT_ID ||
    !env.GOOGLE_HOSTED_DOMAIN ||
    !env.SCHOOL_EMAIL_DOMAIN.startsWith("@")
  ) {
    throw new ApiError(503, "Google sign-in is not configured for this environment.");
  }

  let payload: TokenPayload | undefined;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch (error) {
    if (error instanceof Error && error.name === "GaxiosError") {
      console.error("[auth:google] Google token verification service unavailable");
      throw new ApiError(503, "Google sign-in is temporarily unavailable. Please try again.");
    }
    throw new ApiError(401, "Google sign-in credential is invalid or expired.");
  }

  return normalizeGoogleIdentity(payload);
}

export async function findOrCreateGoogleUser(
  identity: GoogleIdentity,
): Promise<User> {
  try {
    return await prisma.$transaction(async (transaction) => {
      const bySubject = await transaction.user.findUnique({
        where: { googleSubject: identity.subject },
      });

      if (bySubject) {
        if (bySubject.email.toLowerCase() !== identity.email) {
          throw new ApiError(
            409,
            "The email on this Google account has changed. Contact an administrator.",
          );
        }
        if (bySubject.status !== "ACTIVE") {
          throw new ApiError(403, "This EquipHub account is not active.");
        }
        return bySubject;
      }

      const byEmail = await transaction.user.findUnique({
        where: { email: identity.email },
      });

      if (byEmail) {
        if (byEmail.status !== "ACTIVE") {
          throw new ApiError(403, "This EquipHub account is not active.");
        }
        if (byEmail.googleSubject && byEmail.googleSubject !== identity.subject) {
          throw new ApiError(
            409,
            "This school email is already linked to a different Google account.",
          );
        }

        return transaction.user.update({
          where: { id: byEmail.id },
          data: { googleSubject: identity.subject },
        });
      }

      return transaction.user.create({
        data: {
          name: identity.name,
          email: identity.email,
          googleSubject: identity.subject,
          role: "STUDENT",
          status: "ACTIVE",
        },
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const concurrentUser = await prisma.user.findUnique({
        where: { googleSubject: identity.subject },
      });
      if (
        concurrentUser?.email.toLowerCase() === identity.email &&
        concurrentUser.status === "ACTIVE"
      ) {
        return concurrentUser;
      }
      throw new ApiError(
        409,
        "This school email is already linked to a different Google account.",
      );
    }
    throw error;
  }
}
