import { FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Alert, Button, Field, Input, Select } from "../components/ui";

export default function Register() {
  const { registerTraditional } = useAuth();
  const [form, setForm] = useState({
    name: "",
    email: "",
    department: "",
  });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (!privacyAcknowledged) {
      setError("Please acknowledge the privacy notice before continuing.");
      return;
    }
    setBusy(true);
    try {
      const message = await registerTraditional({
        name: form.name,
        email: form.email,
        password,
        department: form.department || undefined,
      });
      setSuccessMessage(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-transparent p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <img
            src="/cspc-logo.png"
            alt="Camarines Sur Polytechnic Colleges seal"
            className="mx-auto mb-3 h-16 w-16 object-contain"
            width="64"
            height="64"
          />
          <p className="text-sm font-semibold text-white">
            Camarines Sur Polytechnic Colleges
          </p>
          <h1 className="text-2xl font-bold text-white">Create your account</h1>
        </div>
        {successMessage ? (
          <div className="card space-y-4 p-6">
            <Alert tone="success">
              {successMessage}
            </Alert>
            <Link
              to="/login"
              className="block text-center font-semibold text-primary-800 hover:underline"
            >
              Return to sign in
            </Link>
          </div>
        ) : (
        <form onSubmit={onSubmit} className="card space-y-4 p-6">
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Full name">
            <Input
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="Juan Dela Cruz"
              required
            />
          </Field>
          <Field label="School email">
            <Input
              type="email"
              value={form.email}
              onChange={(e) => set("email", e.target.value)}
              placeholder="you@my.cspc.edu.ph"
              required
            />
          </Field>
          <Field label="College / Department (optional)">
            <Select
              value={form.department}
              onChange={(e) => set("department", e.target.value)}
            >
              <option value="">Select your college</option>
              <option value="College of Engineering and Architecture (CEA)">
                College of Engineering and Architecture (CEA)
              </option>
              <option value="College of Computer Studies (CCS)">
                College of Computer Studies (CCS)
              </option>
              <option value="College of Health Sciences (CHS)">
                College of Health Sciences (CHS)
              </option>
              <option value="College of Tourism, Hospitality, and Business Management (CTHBM)">
                College of Tourism, Hospitality, and Business Management (CTHBM)
              </option>
              <option value="College of Arts and Science (CAS)">
                College of Arts and Science (CAS)
              </option>
              <option value="College of Technological and Developmental Education (CTDE)">
                College of Technological and Developmental Education (CTDE)
              </option>
            </Select>
          </Field>
          <Field label="Password">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create a strong password"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              required
            />
          </Field>
          <Field label="Confirm password">
            <Input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              required
            />
          </Field>
          <p className="text-xs leading-relaxed text-slate-300">
            Use a unique password. Weak passwords are rejected. You can sign in
            after an administrator approves your account.
          </p>
          <div className="space-y-3 border-t border-slate-700 pt-4">
            <label className="flex items-start gap-3 text-xs leading-relaxed text-slate-300">
              <input
                type="checkbox"
                checked={privacyAcknowledged}
                onChange={(e) => setPrivacyAcknowledged(e.target.checked)}
                required
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
              />
              <span>I have read and understand the EquipHub Privacy Notice below.</span>
            </label>
            <details className="rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs leading-relaxed text-slate-300">
              <summary className="cursor-pointer font-semibold text-primary-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-400">
                Read the EquipHub Privacy Notice
              </summary>
              <div className="mt-3 max-h-64 space-y-3 overflow-y-auto pr-2">
                <section>
                  <h2 className="font-semibold text-white">Information used</h2>
                  <p>
                    This form collects your name, school email, selected
                    college, and password. EquipHub stores a one-way password
                    hash, not the password itself. If you choose Google
                    sign-in, EquipHub receives your name, verified school
                    email, and Google account identifier; it does not receive
                    your Google password.
                  </p>
                </section>
                <section>
                  <h2 className="font-semibold text-white">How it is used</h2>
                  <p>
                    Account details and borrowing activity are used to manage
                    access, administrator approval, equipment requests,
                    reservations, waitlists, requested dates and purpose,
                    check-outs and returns, staff notes, notifications, and
                    eligibility or penalty records.
                  </p>
                </section>
                <section>
                  <h2 className="font-semibold text-white">Access and security</h2>
                  <p>
                    Authorized EquipHub administrators can view information
                    needed to review accounts and manage equipment borrowing.
                    The service uses necessary authentication and CSRF cookies.
                    Security logs may include event times, IP addresses,
                    browser details, and the email used in a failed sign-in.
                  </p>
                </section>
                <section>
                  <h2 className="font-semibold text-white">Retention and requests</h2>
                  <p>
                    The application does not offer self-service account
                    deletion or display a fixed retention schedule for account
                    and borrowing records. For access, correction, retention,
                    or deletion questions, contact an EquipHub administrator or
                    the institution’s designated privacy contact. Records may
                    be needed to manage active borrowing and school operations.
                  </p>
                </section>
              </div>
            </details>
          </div>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Submitting request..." : "Create account"}
          </Button>
          <p className="text-center text-sm text-slate-500">
            Already have an account?{" "}
            <Link
              to="/login"
              className="font-semibold text-primary-800 hover:underline"
            >
              Sign in
            </Link>
          </p>
        </form>
        )}
      </div>
    </div>
  );
}