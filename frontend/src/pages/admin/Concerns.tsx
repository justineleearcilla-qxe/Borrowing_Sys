import { FormEvent, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../../api/client";
import SupportConversation from "../../components/SupportConversation";
import { useAuth } from "../../context/AuthContext";
import {
  concernCategoryLabel,
  concernStatusLabel,
  concernStatusOptions,
  concernStatusTone,
} from "../../lib/supportConcerns";
import { formatDateTime } from "../../lib/format";
import type { SupportConcern, SupportConcernStatus } from "../../types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from "../../components/ui";

export default function AdminConcerns() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [concerns, setConcerns] = useState<SupportConcern[]>([]);
  const [concern, setConcern] = useState<SupportConcern | null>(null);
  const [statusDraft, setStatusDraft] = useState<SupportConcernStatus>("NEW");
  const [reply, setReply] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(Boolean(id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    setError("");
    api
      .get<SupportConcern[]>("/concerns/admin", {
        params: { status: statusFilter },
      })
      .then((response) => {
        if (active) setConcerns(response.data);
      })
      .catch((cause) => {
        if (active) setError(apiErrorMessage(cause));
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter, revision]);

  useEffect(() => {
    let active = true;
    setConcern(null);
    if (!id) {
      setLoadingDetail(false);
      return () => {
        active = false;
      };
    }
    setLoadingDetail(true);
    setError("");
    api
      .get<SupportConcern>(`/concerns/${id}`)
      .then((response) => {
        if (active) {
          setConcern(response.data);
          setStatusDraft(response.data.status);
        }
      })
      .catch((cause) => {
        if (active) setError(apiErrorMessage(cause));
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [id, revision]);

  async function updateStatus() {
    if (!concern || statusDraft === concern.status) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.patch(`/concerns/${concern.id}/status`, {
        status: statusDraft,
      });
      setNotice("Concern status updated.");
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(apiErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!concern) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api.post(`/concerns/${concern.id}/messages`, { body: reply });
      setReply("");
      setNotice("Reply sent. The user will be notified.");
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
        title="Concern reports"
        description="Review user reports, reply, and keep each report’s status up to date."
      />
      {error && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert tone="success" onDismiss={() => setNotice("")}>
            {notice}
          </Alert>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(280px,0.9fr),minmax(0,1.5fr)]">
        <Card overflow="hidden">
          <CardHeader
            title="Inbox"
            actions={
              <Select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                aria-label="Filter concern reports by status"
                className="w-full sm:w-auto"
              >
                <option value="ALL">All statuses</option>
                {concernStatusOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            }
          />
          {loadingList ? (
            <div className="flex justify-center py-12 text-primary-800">
              <Spinner className="h-6 w-6" />
            </div>
          ) : concerns.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No reports in this view" />
            </div>
          ) : (
            <div className="max-h-[70vh] divide-y divide-slate-200 overflow-y-auto">
              {concerns.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(`/admin/concerns/${item.id}`)}
                  aria-pressed={id === String(item.id)}
                  className={`block w-full px-4 py-3 text-left transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-700 ${
                    id === String(item.id) ? "bg-slate-800/80" : ""
                  }`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-800">
                        {item.subject}
                      </span>
                      <span className="mt-1 block truncate text-xs text-slate-500">
                        {item.reporter?.name} · {item.reporter?.email}
                      </span>
                    </span>
                    <Badge tone={concernStatusTone(item.status)}>
                      {concernStatusLabel(item.status)}
                    </Badge>
                  </span>
                  <span className="mt-2 block text-xs text-slate-500">
                    {concernCategoryLabel(item.category)} ·{" "}
                    {item.messageCount ?? 0} messages ·{" "}
                    {formatDateTime(item.updatedAt)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </Card>

        {loadingDetail ? (
          <Card>
            <div className="flex justify-center py-16 text-primary-800">
              <Spinner className="h-7 w-7" />
            </div>
          </Card>
        ) : !id || !concern ? (
          <Card>
            <div className="p-5">
              <EmptyState
                title="Choose a report"
                hint="Select a concern from the inbox to read and respond."
              />
            </div>
          </Card>
        ) : (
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
              <div className="flex flex-wrap items-start justify-between gap-2 text-xs text-slate-500">
                <p>
                  {concern.reporter?.name} · {concern.reporter?.email}
                  <br />
                  {concernCategoryLabel(concern.category)} · Submitted{" "}
                  {formatDateTime(concern.createdAt)}
                </p>
                <div className="flex items-center gap-2">
                  <Select
                    value={statusDraft}
                    onChange={(event) =>
                      setStatusDraft(event.target.value as SupportConcernStatus)
                    }
                    aria-label="Concern status"
                    className="w-auto"
                  >
                    {concernStatusOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void updateStatus()}
                    disabled={busy || statusDraft === concern.status}
                  >
                    Save status
                  </Button>
                </div>
              </div>

              <SupportConversation
                messages={concern.messages ?? []}
                currentUserId={user?.id ?? 0}
              />

              <form onSubmit={sendReply} className="space-y-3 border-t border-slate-200 pt-5">
                <label htmlFor="admin-concern-reply" className="label">
                  Reply to the user
                </label>
                <Textarea
                  id="admin-concern-reply"
                  value={reply}
                  onChange={(event) => setReply(event.target.value)}
                  rows={4}
                  maxLength={5000}
                  required
                  placeholder="Write a reply visible to the user..."
                />
                <div className="flex justify-end">
                  <Button type="submit" disabled={busy || !reply.trim()}>
                    {busy ? "Sending..." : "Send reply"}
                  </Button>
                </div>
              </form>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
