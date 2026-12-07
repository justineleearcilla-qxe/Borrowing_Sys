import axios from "axios";

export const api = axios.create({
  baseURL:
    (import.meta as unknown as { env: Record<string, string> }).env
      .VITE_API_URL || "/api",
  withCredentials: true,
});

let csrfToken: string | null = null;
let csrfTokenRequest: Promise<string> | null = null;

function isPublicPage(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/catalog" ||
    pathname === "/auth/cspc-verify" ||
    pathname.startsWith("/items/")
  );
}

async function getCsrfToken(): Promise<string> {
  if (csrfToken) return csrfToken;
  if (!csrfTokenRequest) {
    csrfTokenRequest = api
      .get<{ csrfToken?: unknown }>("/auth/csrf")
      .then((response) => {
        const token = response.data?.csrfToken;
        if (typeof token !== "string" || token.length === 0) {
          throw new Error("The server did not provide a CSRF token");
        }
        csrfToken = token;
        return token;
      });
  }
  try {
    return await csrfTokenRequest;
  } finally {
    csrfTokenRequest = null;
  }
}

export function resetCsrfTokenCache(): void {
  csrfToken = null;
  csrfTokenRequest = null;
}

api.interceptors.request.use(async (config) => {
  const method = (config.method ?? "GET").toUpperCase();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    config.headers["X-CSRF-Token"] = await getCsrfToken();
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const message = error?.response?.data?.message;
    if (
      error?.response?.status === 403 &&
      typeof message === "string" &&
      message.startsWith("CSRF token")
    ) {
      resetCsrfTokenCache();
    }
    if (
      error?.response?.status === 401 &&
      !isPublicPage(window.location.pathname)
    ) {
      window.location.href = "/login";
    }
    return Promise.reject(error);
  },
);

export function apiErrorMessage(
  error: unknown,
  fallback = "Something went wrong",
): string {
  return apiError(error, fallback).message;
}

export interface ApiFailure {
  message: string;
  /** HTTP status, or null when the request never reached the server. */
  status: number | null;
}

/**
 * Same message resolution as apiErrorMessage, but keeps the status so a
 * caller can branch on it - ItemDetail only offers the waitlist when the
 * reservation failed with 409 (dates taken), not on a network blip.
 */
export function apiError(
  error: unknown,
  fallback = "Something went wrong",
): ApiFailure {
  if (axios.isAxiosError(error)) {
    const response = error.response;
    return {
      message:
        (response?.data as { message?: string } | undefined)?.message ??
        error.message ??
        fallback,
      status: response?.status ?? null,
    };
  }
  return { message: fallback, status: null };
}

export async function downloadFile(
  url: string,
  filename: string,
): Promise<void> {
  const res = await api.get(url, { responseType: "blob" });
  const blobUrl = URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}
