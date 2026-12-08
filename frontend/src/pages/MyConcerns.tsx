import { FormEvent, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import SupportConversation from "../components/SupportConversation";
import { useAuth } from "../context/AuthContext";
import {
  concernCategoryLabel,
  concernCategoryOptions,
  concernStatusLabel,
  concernStatusTone,
} from "../lib/supportConcerns";
import { formatDateTime } from "../lib/format";
import type {
  SupportConcern,
  SupportConcernCategory,
} from "../types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from "../components/ui";

export default function MyConcerns() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [concerns, setConcerns] = useState<SupportConcern[]>([]);
  const [concern, setConcern] = useState<SupportConcern | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reportError, setReportError] = useState("");
  const [revision, setRevision] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [category, setCategory] = useState<SupportConcernCategory>("OTHER");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setConcern(null);

    const load = id
      ? api.get<SupportConcern>(`/concerns/${id}`).then((res) => {
          if (active) setConcern(res.data);
        })
      : api.get<SupportConcern[]>("/concerns/mine").then((res) => {
          if (active) setConcerns(res.data);
        });

    load
      .catch((cause) => {
        if (active) setError(apiErrorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, revision]);

  async function submitConcern(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setReportError("");
    try {
      const response = await api.post<SupportConcern>("/concerns", {
        category,
        subject,
        message,
      });
      setReportOpen(false);
      setCategory("OTHER");
      setSubject("");
      setMessage("");
      navigate(`/my-concerns/${response.data.id}`);
    } catch (cause) {
      setReportError(apiErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!concern) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/concerns/${concern.id}/messages`, { body: reply });
      setReply("");
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(apiErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={id ? "Concern details" : "My concerns"}
        description={
          id
            ? "View replies and continue the conversation with the equipment desk."
            : "Report an issue and follow its status or replies here."
        }
        actions={
          id ? (
            <Button variant="secondary" onClick={() => navigate("/my-concerns")}>
              Back to my concerns
            </Button>
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                setReportError("");
                setReportOpen(true);
              }}
            >
              Report a concern
            </Button>
          )
        }
      />

      {error && !reportOpen && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16 text-primary-800">
          <Spinner className="h-7 w-7" />
        </div>
      ) : id ? (
        concern ? (
          <Card overflow="hidden">
            <CardHeader
              title={concern.subject}
              actions={
                <Badge tone={concernStatusTone(concern.status)}>
                  {concernStatusLabel(concern.status)}
                </Badge>
              }
            />
            <div className="space-y-5 p-4 sm:p-5">
              <p className="text-xs text-slate-500">
                {concernCategoryLabel(concern.category)} · Updated{" "}
                {formatDateTime(concern.updatedAt)}
              </p>
              <SupportConversation
                messages={concern.messages ?? []}
                currentUserId={user?.id ?? 0}
              />
              {concern.status === "RESOLVED" && (
                <p className="text-xs text-slate-500">
                  Sending a reply will reopen this concern for review.
                </p>
              )}
              <form onSubmit={sendReply} className="space-y-3 border-t border-slate-200 pt-5">
                <label htmlFor="concern-reply" className="label">
                  Add a reply
                </label>
                <Textarea
                  id="concern-reply"
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  rows={4}
                  maxLength={5000}
                  required
                  aria-describedby="concern-reply-hint"
                  placeholder="Add details or respond to the equipment desk..."
                />
                <p id="concern-reply-hint" className="text-xs text-slate-500">
                  Do not include passwords or other sensitive information.
                </p>
                <div className="flex justify-end">
                  <Button type="submit" disabled={busy || !reply.trim()}>
                    {busy ? "Sending..." : "Send reply"}
                  </Button>
                </div>
              </form>
            </div>
          </Card>
        ) : (
          <EmptyState
            title="Concern unavailable"
            hint="It may have been removed or you may not have access to it."
          />
        )
      ) : concerns.length === 0 ? (
        <Card>
          <div className="p-5">
            <EmptyState
              title="No concerns reported"
              hint="If something needs attention, report it here and the equipment desk can follow up."
            />
          </div>
        </Card>
      ) : (
        <Card overflow="hidden">
          <CardHeader title="Your reports" />
          <div className="divide-y divide-slate-200">
            {concerns.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(`/my-concerns/${item.id}`)}
                className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-4 text-left transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-700 sm:px-5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-800">
                    {item.subject}
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">
                    {concernCategoryLabel(item.category)} · Updated{" "}
                    {formatDateTime(item.updatedAt)} ·{" "}
                    {item.messageCount ?? 0} messages
                  </span>
                </span>
                <Badge tone={concernStatusTone(item.status)}>
                  {concernStatusLabel(item.status)}
                </Badge>
              </button>
            ))}
          </div>
        </Card>
      )}

      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title="Report a concern"
        showCloseButton={false}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setReportOpen(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="report-concern-form"
              disabled={busy || !subject.trim() || message.trim().length < 10}
            >
              {busy ? "Submitting..." : "Submit concern"}
            </Button>
          </>
        }
      >
        <form
          id="report-concern-form"
          onSubmit={submitConcern}
          className="space-y-4"
        >
          <p className="text-sm text-slate-600">
            The equipment desk can reply here. Please do not include passwords
            or other sensitive information.
          </p>
          {reportError && <Alert tone="error">{reportError}</Alert>}
          <div>
            <label htmlFor="concern-category" className="label">
              Category
            </label>
            <Select
              id="concern-category"
              value={category}
              onChange={(event) =>
                setCategory(event.target.value as SupportConcernCategory)
              }
            >
              {concernCategoryOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="concern-subject" className="label">
              Subject
            </label>
            <input
              id="concern-subject"
              className="input"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              minLength={4}
              maxLength={120}
              required
              autoComplete="off"
              placeholder="Briefly describe the issue"
            />
          </div>
          <div>
            <label htmlFor="concern-details" className="label">
              Details
            </label>
            <Textarea
              id="concern-details"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              minLength={10}
              maxLength={5000}
              rows={5}
              required
              placeholder="Tell us what happened and what you need help with."
            />
          </div>
        </form>
      </Modal>
    </>
  );
}
