import { FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Alert, Button, Field, Input, Select } from "../components/ui";
import { Icon } from "../components/Icon";

export default function Register() {
  const { register } = useAuth();
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    confirm: "",
    department: "",
  });
  const [error, setError] = useState("");
  const [registered, setRegistered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (form.password !== form.confirm) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      await register({
        name: form.name,
        email: form.email,
        password: form.password,
        department: form.department || undefined,
      });
      setRegistered(true);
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
          <p className="text-sm text-slate-300">
            Register with your CSPC email ending in @my.cspc.edu.ph
          </p>
        </div>
        {registered ? (
          <div className="card space-y-4 p-6">
            <Alert tone="success">
              Your account is active. You can now sign in.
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
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Password">
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  value={form.password}
                  onChange={(e) => set("password", e.target.value)}
                  placeholder="Min. 8 characters"
                  required
                  minLength={8}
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
                  value={form.confirm}
                  onChange={(e) => set("confirm", e.target.value)}
                  required
                  minLength={8}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((visible) => !visible)}
                  aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                  aria-pressed={showConfirmPassword}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800"
                >
                  <Icon name={showConfirmPassword ? "eye-off" : "eye"} className="h-5 w-5" />
                </button>
              </div>
            </Field>
          </div>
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
          <p className="text-xs leading-relaxed text-slate-500">
            Your name, school email, college, and requests are used to manage
            your account and equipment borrowing. Your password is stored as a
            one-way hash, not as readable text. Authorized administrators can
            view your account and request details to manage the service.
          </p>
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Creating account..." : "Register"}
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
