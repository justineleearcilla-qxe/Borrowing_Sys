import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { IssuedDeskCode, Loan } from "../types";
import {
  daysUntil,
  formatDate,
  formatDateTime,
  isDueSoon,
  loanStatusTone,
} from "../lib/format";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  Select,
  Spinner,
} from "../components/ui";
import { Icon } from "../components/Icon";

type LoanGroup =
  | { kind: "single"; loan: Loan }
  | { kind: "batch"; batchId: string; loans: Loan[] };

type DeskCodeAction = "checkout" | "return";

function deskCodeKey(loanId: number, action: DeskCodeAction): string {
  return `loan-${loanId}-${action}`;
}

/** Collapse loans sharing a batchId (one cart checkout) into a single group. */
function groupLoans(loans: Loan[]): LoanGroup[] {
  const out: LoanGroup[] = [];
  const batches = new Map<string, Extract<LoanGroup, { kind: "batch" }>>();
  for (const loan of loans) {
    if (!loan.batchId) {
      out.push({ kind: "single", loan });
      continue;
    }
    const existing = batches.get(loan.batchId);
    if (existing) {
      existing.loans.push(loan);
      continue;
    }
    const group: Extract<LoanGroup, { kind: "batch" }> = {
      kind: "batch",
      batchId: loan.batchId,
      loans: [loan],
    };
    batches.set(loan.batchId, group);
    out.push(group);
  }
  return out;
}

function LoanRow({
  loan,
  cancellingId,
  onCancel,
}: {
  loan: Loan;
  cancellingId: number | null;
  onCancel: (id: number) => void;
}) {
  const due = isDueSoon(loan.status, loan.returnDate);
  const overdue = loan.status === "OVERDUE";
  const cancelled =
    loan.status === "REJECTED" && loan.remarks?.includes("Cancelled by borrower");
  return (
    <div className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to={`/items/${loan.item.id}`}
            className="text-sm font-bold text-slate-800 hover:text-primary-800 hover:underline"
          >
            {loan.item.name}
          </Link>
          <span className="ml-2 font-mono text-[11px] text-slate-400">
            {loan.item.code}
          </span>
          <p className="mt-1 text-xs text-slate-500">
            Quantity: {loan.quantity} - Date needed:{" "}
            {formatDate(loan.dateNeeded)} - Return by:{" "}
            <span
              className={
                overdue
                  ? "font-bold text-red-600"
                  : due
                    ? "font-bold text-amber-600"
                    : ""
              }
            >
              {formatDate(loan.returnDate)}
            </span>
            {overdue && ` (${Math.abs(daysUntil(loan.returnDate))} day(s) late)`}
            {due && !overdue && " (due soon)"}
          </p>
          <p className="mt-1 max-w-xl text-xs italic text-slate-500">
            Purpose: {loan.purpose}
          </p>
          {loan.remarks && (
            <p className="mt-1 max-w-xl text-xs text-slate-500">
              Remarks: {loan.remarks}
            </p>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <Badge tone={(cancelled ? "gray" : loanStatusTone[loan.status]) as never}>
            {cancelled ? "CANCELLED" : loan.status}
          </Badge>
          {(loan.status === "PENDING" || loan.status === "APPROVED") && (
            <Button
              variant="danger"
              size="sm"
              onClick={() => onCancel(loan.id)}
              disabled={cancellingId === loan.id}
            >
              {cancellingId === loan.id ? "Cancelling..." : "Cancel"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function localDateKey(value: string | Date): string {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function MyLoans() {
  const { user } = useAuth();
  const [loans, setLoans] = useState<Loan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"active" | "history">("active");
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [codeBusyKey, setCodeBusyKey] = useState<string | null>(null);
  const [issuedCodes, setIssuedCodes] = useState<Record<string, IssuedDeskCode>>({});
  const [deskMode, setDeskMode] = useState<DeskCodeAction | null>(null);
  const [selectedLoanId, setSelectedLoanId] = useState<number | null>(null);
  const [modalError, setModalError] = useState("");

  const todayKey = localDateKey(new Date());
  const checkoutLoans = useMemo(
    () => loans.filter((loan) => loan.status === "APPROVED"),
    [loans],
  );
  const returnLoans = useMemo(
    () => loans.filter((loan) => loan.status === "BORROWED" || loan.status === "OVERDUE"),
    [loans],
  );
  const modalLoans = deskMode === "checkout" ? checkoutLoans : deskMode === "return" ? returnLoans : [];
  const selectedLoan = useMemo(
    () => modalLoans.find((loan) => loan.id === selectedLoanId) ?? null,
    [modalLoans, selectedLoanId],
  );
  const selectedDateMismatch =
    deskMode === "checkout" &&
    selectedLoan !== null &&
    localDateKey(selectedLoan.dateNeeded) > todayKey;
  const selectedCodeKey =
    selectedLoan && deskMode ? deskCodeKey(selectedLoan.id, deskMode) : "";
  const selectedIssuedCode = selectedCodeKey ? issuedCodes[selectedCodeKey] : undefined;

  function load() {
    setLoading(true);
    api
      .get<Loan[]>("/loans/mine")
      .then((res) => setLoans(res.data))
      .catch((e) => setError(apiErrorMessage(e)))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function cancel(id: number) {
    if (!window.confirm("Cancel this uncollected request? This releases its hold.")) return;
    setCancellingId(id);
    try {
      await api.delete(`/loans/${id}`);
      load();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setCancellingId(null);
    }
  }

  async function issueCode(loan: Loan, action: DeskCodeAction) {
    setModalError("");
    if (action === "checkout" && localDateKey(loan.dateNeeded) > todayKey) {
      setModalError(
        `This item cannot be checked out yet. Its date needed is ${formatDate(loan.dateNeeded)}.`,
      );
      return;
    }
    const key = deskCodeKey(loan.id, action);
    setCodeBusyKey(key);
    try {
      const response = await api.post<IssuedDeskCode>(
        `/desk-codes/loans/${loan.id}/${action}`,
      );
      setIssuedCodes((current) => ({ ...current, [key]: response.data }));
    } catch (e) {
      setModalError(apiErrorMessage(e));
    } finally {
      setCodeBusyKey(null);
    }
  }

  function openDeskModal(mode: DeskCodeAction) {
    setModalError("");
    setSelectedLoanId(null);
    setDeskMode(mode);
  }

  const active = useMemo(
    () => loans.filter((l) => !["RETURNED", "REJECTED", "EXPIRED"].includes(l.status)),
    [loans],
  );
  const history = useMemo(
    () => loans.filter((l) => ["RETURNED", "REJECTED", "EXPIRED"].includes(l.status)),
    [loans],
  );
  const shown = tab === "active" ? active : history;
  const groups = useMemo(() => groupLoans(shown), [shown]);

  return (
    <>
      <PageHeader
        title="My Loans"
        description="Eligible requests are approved automatically. Pick up by the selected date; expired requests move to History. Generate a code here and present it with your school ID at the equipment desk."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => openDeskModal("checkout")}
              disabled={checkoutLoans.length === 0}
            >
              Check out
            </Button>
            <Button
              variant="secondary"
              onClick={() => openDeskModal("return")}
              disabled={returnLoans.length === 0}
            >
              Return
            </Button>
          </div>
        }
      />
      {error && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      <div className="mb-4 flex gap-2">
        {(
          [
            ["active", `Active (${active.length})`],
            ["history", `History (${history.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`border px-4 py-2 text-sm font-semibold transition-colors ${
              tab === key
                ? "rounded-lg border-primary-800 bg-white text-primary-800 shadow-sm"
                : "rounded-lg border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <Card>
        <CardHeader
          title={
            tab === "active"
              ? "Active requests and loans"
              : "Returned, cancelled, rejected, and expired"
          }
        />
        {loading ? (
          <div className="flex justify-center py-16 text-primary-800">
            <Spinner className="h-7 w-7" />
          </div>
        ) : shown.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title={tab === "active" ? "No active loans" : "No history yet"}
              hint="Requests you submit will show up here."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {groups.map((g) =>
              g.kind === "single" ? (
                <LoanRow
                  key={g.loan.id}
                  loan={g.loan}
                  cancellingId={cancellingId}
                  onCancel={cancel}
                />
              ) : (
                <div key={g.batchId} className="bg-primary-50/40">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-primary-50 px-4 py-2 sm:px-5">
                    <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-primary-800">
                      <Icon name="cart" className="h-3.5 w-3.5" />
                      Multi-item request - {g.loans.length} items
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Submitted {formatDate(g.loans[0].createdAt)}
                    </p>
                  </div>
                  <div className="divide-y divide-slate-200">
                    {g.loans.map((l) => (
                      <LoanRow
                        key={l.id}
                        loan={l}
                        cancellingId={cancellingId}
                        onCancel={cancel}
                      />
                    ))}
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </Card>

      <Modal
        open={deskMode !== null}
        onClose={() => setDeskMode(null)}
        title={deskMode === "checkout" ? "Check out equipment" : "Return equipment"}
        showCloseButton={false}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeskMode(null)}>
              Close
            </Button>
            {selectedLoan && deskMode && (
              <Button
                disabled={codeBusyKey === selectedCodeKey || selectedDateMismatch}
                onClick={() => void issueCode(selectedLoan, deskMode)}
              >
                {codeBusyKey === selectedCodeKey
                  ? "Generating..."
                  : selectedIssuedCode
                    ? `Generate new ${deskMode === "checkout" ? "pickup" : "return"} code`
                    : `Generate ${deskMode === "checkout" ? "pickup" : "return"} code`}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          {modalError && <Alert tone="error">{modalError}</Alert>}
          {modalLoans.length === 0 ? (
            <EmptyState
              title={
                deskMode === "checkout"
                  ? "No approved items to check out"
                  : "No borrowed items to return"
              }
            />
          ) : (
            <>
              <div className="space-y-2">
                <p className="label">
                  Select an item (click again to deselect)
                </p>
                <div className="max-h-56 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200">
                  {modalLoans.map((loan) => {
                    const isSelected = selectedLoanId === loan.id;
                    const notYetDue =
                      deskMode === "checkout" &&
                      localDateKey(loan.dateNeeded) > todayKey;
                    return (
                      <button
                        key={loan.id}
                        type="button"
                        onClick={() => {
                          setModalError("");
                          setSelectedLoanId(isSelected ? null : loan.id);
                        }}
                        className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm transition-colors ${
                          isSelected
                            ? "bg-slate-800/80 text-slate-100"
                            : "text-slate-800 hover:bg-white/10"
                        }`}
                        aria-pressed={isSelected}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold">
                            #{loan.id} · {loan.item.name}{" "}
                            <span className="font-mono text-xs font-normal text-slate-500">
                              ({loan.item.code})
                            </span>
                          </p>
                          <p className="text-xs text-slate-500">
                            Qty {loan.quantity} · Needed {formatDate(loan.dateNeeded)} · Return{" "}
                            {formatDate(loan.returnDate)}
                          </p>
                        </div>
                        <Badge tone={notYetDue ? "yellow" : isSelected ? "blue" : "gray"}>
                          {notYetDue
                            ? `Starts ${formatDate(loan.dateNeeded)}`
                            : isSelected
                              ? "Selected"
                              : "Select"}
                        </Badge>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedLoan && deskMode && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
                  {selectedDateMismatch && (
                    <Alert tone="warning">
                      You can check out this item starting{" "}
                      {formatDate(selectedLoan.dateNeeded)}.
                    </Alert>
                  )}

                  <div className="space-y-0.5 text-xs text-slate-600">
                    <p>
                      <span className="font-semibold text-slate-800">Borrower:</span>{" "}
                      {user?.name} (User ID #{user?.id})
                    </p>
                    <p>
                      <span className="font-semibold text-slate-800">Email:</span>{" "}
                      {user?.email}
                    </p>
                  </div>

                  {selectedIssuedCode ? (
                    <div
                      className="desk-code-card rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-center"
                      role="status"
                    >
                      <p className="text-xs font-semibold uppercase tracking-wider text-primary-900">
                        {deskMode === "checkout" ? "Pickup code" : "Return code"}
                      </p>
                      <p className="mt-1 font-mono text-3xl font-bold tracking-[0.28em] text-primary-950">
                        {selectedIssuedCode.code}
                      </p>
                      <p className="mt-1 text-xs text-primary-900">
                        Expires {formatDateTime(selectedIssuedCode.expiresAt)}
                      </p>
                    </div>
                  ) : (
                    !selectedDateMismatch && (
                      <p className="text-xs text-slate-500">
                        Click{" "}
                        <span className="font-semibold text-slate-700">
                          Generate {deskMode === "checkout" ? "pickup" : "return"} code
                        </span>{" "}
                        below, then show this popup and your school ID at the equipment desk.
                      </p>
                    )
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
