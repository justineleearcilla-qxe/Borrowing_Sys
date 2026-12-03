import "dotenv/config";

function str(name: string, fallback = ""): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

const legacySchoolEmailDomain = str("LEGACY_SCHOOL_EMAIL_DOMAIN").trim().toLowerCase();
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
  DATABASE_URL: str("DATABASE_URL"),
  JWT_SECRET: str("JWT_SECRET", "dev-secret-change-me"),
  JWT_EXPIRES_IN: str("JWT_EXPIRES_IN", "7d"),
  CLIENT_ORIGIN: str("CLIENT_ORIGIN", "http://localhost:5173"),
  SCHOOL_EMAIL_DOMAIN: str("SCHOOL_EMAIL_DOMAIN", "@my.cspc.edu.ph").toLowerCase(),
  LEGACY_SCHOOL_EMAIL_DOMAIN: legacySchoolEmailDomain,
  LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL: legacySchoolEmailLoginUntilValue
    ? new Date(legacySchoolEmailLoginUntilValue)
    : null,
  SMTP_HOST: str("SMTP_HOST"),
  SMTP_PORT: Number(str("SMTP_PORT", "587")),
  SMTP_USER: str("SMTP_USER"),
  SMTP_PASS: str("SMTP_PASS"),
  MAIL_FROM: str("MAIL_FROM", "Equipment Desk <no-reply@school.edu>"),
  UPLOAD_DIR: str("UPLOAD_DIR", "uploads"),
};
