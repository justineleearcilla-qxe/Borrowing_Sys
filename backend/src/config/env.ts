import "dotenv/config";

function str(name: string, fallback = ""): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

const legacySchoolEmailDomain = str("LEGACY_SCHOOL_EMAIL_DOMAIN").trim().toLowerCase();
const schoolEmailDomain = str("SCHOOL_EMAIL_DOMAIN", "@my.cspc.edu.ph").trim().toLowerCase();
const emailLinkRegistrationEnabledValue = str(
  "EMAIL_LINK_REGISTRATION_ENABLED",
  "false",
)
  .trim()
  .toLowerCase();
const legacySchoolEmailLoginUntilValue = str("LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL").trim();
const isoDateTimeWithTimezone =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

if (Boolean(legacySchoolEmailDomain) !== Boolean(legacySchoolEmailLoginUntilValue)) {
  throw new Error(
    "LEGACY_SCHOOL_EMAIL_DOMAIN and LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL must be configured together",
  );
}
if (legacySchoolEmailDomain && !legacySchoolEmailDomain.startsWith("@")) {
  throw new Error("LEGACY_SCHOOL_EMAIL_DOMAIN must start with @");
}
if (!["true", "false"].includes(emailLinkRegistrationEnabledValue)) {
  throw new Error("EMAIL_LINK_REGISTRATION_ENABLED must be true or false");
}
if (
  legacySchoolEmailLoginUntilValue &&
  (!isoDateTimeWithTimezone.test(legacySchoolEmailLoginUntilValue) ||
    !Number.isFinite(Date.parse(legacySchoolEmailLoginUntilValue)))
) {
  throw new Error(
    "LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL must be a valid ISO timestamp with a timezone",
  );
}

export const env = {
  PORT: Number(str("PORT", "4000")),
  NODE_ENV: str("NODE_ENV", "development"),
  DATABASE_URL: str("DATABASE_URL"),
  JWT_SECRET: str("JWT_SECRET", "dev-secret-change-me"),
  JWT_EXPIRES_IN: str("JWT_EXPIRES_IN", "7d"),
  CLIENT_ORIGIN: str("CLIENT_ORIGIN", "http://localhost:5173"),
  SCHOOL_EMAIL_DOMAIN: schoolEmailDomain,
  EMAIL_LINK_REGISTRATION_ENABLED: emailLinkRegistrationEnabledValue === "true",
  GOOGLE_CLIENT_ID: str("GOOGLE_CLIENT_ID").trim(),
  GOOGLE_HOSTED_DOMAIN: str(
    "GOOGLE_HOSTED_DOMAIN",
    schoolEmailDomain.replace(/^@/, ""),
  ).trim().toLowerCase(),
  LEGACY_SCHOOL_EMAIL_DOMAIN: legacySchoolEmailDomain,
  LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL: legacySchoolEmailLoginUntilValue
    ? new Date(legacySchoolEmailLoginUntilValue)
    : null,
  SMTP_HOST: str("SMTP_HOST"),
  SMTP_PORT: Number(str("SMTP_PORT", "587")),
  SMTP_USER: str("SMTP_USER"),
  SMTP_PASS: str("SMTP_PASS"),
  MAIL_FROM: str("MAIL_FROM", "Equipment Desk <no-reply@school.edu>"),
  CSRF_SECRET: str("CSRF_SECRET", "dev-csrf-secret-change-me"),
  ACCESS_TOKEN_TTL_MS: Number(str("ACCESS_TOKEN_TTL_MS", "900000")),
  REFRESH_TOKEN_TTL_MS: Number(str("REFRESH_TOKEN_TTL_MS", "604800000")),
  IDLE_TIMEOUT_MS: Number(str("IDLE_TIMEOUT_MS", "1800000")),
  ABSOLUTE_TIMEOUT_MS: Number(str("ABSOLUTE_TIMEOUT_MS", "28800000")),
  UPLOAD_DIR: str("UPLOAD_DIR", "uploads"),
};

if (
  env.GOOGLE_CLIENT_ID &&
  (!env.SCHOOL_EMAIL_DOMAIN.startsWith("@") || !env.GOOGLE_HOSTED_DOMAIN)
) {
  throw new Error(
    "Google sign-in requires SCHOOL_EMAIL_DOMAIN and GOOGLE_HOSTED_DOMAIN to be configured",
  );
}

if (env.NODE_ENV === "production") {
  const origins = env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean);
  const hasInvalidOrigin = origins.some((origin) => {
    try {
      const parsed = new URL(origin);
      return parsed.protocol !== "https:" || parsed.origin !== origin;
    } catch {
      return true;
    }
  });
  if (!origins.length || hasInvalidOrigin) {
    throw new Error("Set CLIENT_ORIGIN to one or more exact HTTPS frontend origins in production");
  }
  if (
    env.JWT_SECRET.length < 32 ||
    env.JWT_SECRET === "dev-secret-change-me" ||
    env.JWT_SECRET === "change-me-in-production"
  ) {
    throw new Error("Set JWT_SECRET to a unique random value of at least 32 characters in production");
  }
  if (
    env.CSRF_SECRET.length < 32 ||
    env.CSRF_SECRET === "dev-csrf-secret-change-me" ||
    env.CSRF_SECRET === "change-me-in-production"
  ) {
    throw new Error(
      "Set CSRF_SECRET to a unique random value of at least 32 characters in production",
    );
  }
}
