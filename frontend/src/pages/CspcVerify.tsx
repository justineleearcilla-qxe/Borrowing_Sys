import { FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Alert, Button, Field, Input } from "../components/ui";
import { Icon } from "../components/Icon";

export default function CspcVerify() {
  const [searchParams] = useSearchParams();
  const { completeRegistration } = useAuth();
  const [token] = useState(
    () => searchParams.get("token") ?? window.location.hash.slice(1),
  );
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!token) {
      setError("This verification link is missing its token. Request a new link.");
    } else if (window.location.search || window.location.hash) {
      navigate("/auth/cspc-verify", { replace: true });
    }
  }, [token, navigate]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await completeRegistration(token, password);
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not complete registration. Request a new verification link.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-transparent p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-white">Verify your email</h1>
          <p className="mt-2 text-sm text-slate-300">
            Set a password to finish creating your EquipHub account.
          </p>
        </div>
        <form onSubmit={onSubmit} className="card space-y-4 p-6">
          {error && <Alert tone="error">{error}</Alert>}
          {token && (
            <>
              <Field label="Create password">
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800"
                  >
                    <Icon name={showPassword ? "eye-off" : "eye"} className="h-5 w-5" />
                  </button>
                </div>
              </Field>
              <Field label="Confirm password">
                <div className="relative">
                  <Input
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((visible) => !visible)}
                    aria-label={
                      showConfirmPassword ? "Hide password" : "Show password"
                    }
                    aria-pressed={showConfirmPassword}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800"
                  >
                    <Icon
                      name={showConfirmPassword ? "eye-off" : "eye"}
                      className="h-5 w-5"
                    />
                  </button>
                </div>
              </Field>
              <p className="text-xs leading-relaxed text-slate-500">
                Use a unique password for EquipHub. The verification link
                expires after 15 minutes and works only once.
              </p>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "Creating account..." : "Verify email and create account"}
              </Button>
            </>
          )}
          <p className="text-center text-sm text-slate-500">
            Need a fresh verification link?{" "}
            <Link
              to="/register"
              className="font-semibold text-primary-800 hover:underline"
            >
              Register again
            </Link>
            <span className="mx-1">·</span>
            <Link
              to="/login"
              className="font-semibold text-primary-800 hover:underline"
            >
              Return to sign in
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}