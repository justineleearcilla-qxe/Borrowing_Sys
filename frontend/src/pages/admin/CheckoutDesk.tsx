import { useEffect, useState } from "react";
import { api, apiErrorMessage } from "../../api/client";
import type { Item, Loan, Reservation } from "../../types";
import { formatDate, formatDateTime, loanStatusTone } from "../../lib/format";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from "../../components/ui";

const OPEN_STATUSES = ["PENDING", "APPROVED", "BORROWED", "OVERDUE"] as const;

interface DeskSearchResult {
  item: Item;
  openLoans: Loan[];
}

function localDateKey(value: string | Date): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function LoanActions({
  loan,
  busy,
  onApprove,
  onCheckout,
  onReturn,
}: {
  loan: Loan;
  busy: boolean;
  onApprove: (loan: Loan) => void;
  onCheckout: (loan: Loan) => void;
  onReturn: (loan: Loan) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {loan.status === "PENDING" && (
        <Button
          variant="success"
          size="sm"
          disabled={busy}
          onClick={() => onApprove(loan)}
        >
          Approve
        </Button>
      )}
      {loan.status === "APPROVED" && (
        <Button size="sm" disabled={busy} onClick={() => onCheckout(loan)}>
          Check out
        </Button>
      )}
      {(loan.status === "BORROWED" || loan.status === "OVERDUE") && (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => onReturn(loan)}
        >
          Process return
        </Button>
      )}
    </div>
  );
}

export default function AdminCheckoutDesk() {
  const searchPlaceholder = "Search item, code, or borrower";
  const [todayLoans, setTodayLoans] = useState<Loan[]>([]);
  const [todayReservations, setTodayReservations] = useState<Reservation[]>([]);
  const [todayLoading, setTodayLoading] = useState(true);
  const [todayError, setTodayError] = useState("");
  const [actionError, setActionError] = useState("");
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<DeskSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [checkoutLoan, setCheckoutLoan] = useState<Loan | null>(null);
  const [checkoutVerified, setCheckoutVerified] = useState(false);
  const [checkoutCode, setCheckoutCode] = useState("");
  const [returnLoan, setReturnLoan] = useState<Loan | null>(null);
  const [returnOutcome, setReturnOutcome] = useState("OK");
  const [returnNote, setReturnNote] = useState("");
  const [returnCode, setReturnCode] = useState("");
  const [returnIdentityVerified, setReturnIdentityVerified] = useState(false);
  const [returnConditionVerified, setReturnConditionVerified] = useState(false);
  const [pickupReservation, setPickupReservation] = useState<Reservation | null>(null);
  const [pickupCode, setPickupCode] = useState("");
  const [pickupVerified, setPickupVerified] = useState(false);

  const todayKey = localDateKey(new Date());
  const selectedResult =
    searchResults.find((result) => result.item.id === selectedItemId) ?? null;

  async function loadToday() {
    setTodayLoading(true);
    setTodayError("");
    try {
      const [approved, borrowed, overdue, reservations] = await Promise.all([
        api.get<Loan[]>("/loans", { params: { status: "APPROVED" } }),
        api.get<Loan[]>("/loans", { params: { status: "BORROWED" } }),
        api.get<Loan[]>("/loans", { params: { status: "OVERDUE" } }),
        api.get<Reservation[]>("/reservations", {
          params: { status: "APPROVED" },
        }),
      ]);
      const readyLoans = approved.data.filter(
        (loan) => localDateKey(loan.dateNeeded) <= todayKey,
      );
      const dueLoans = borrowed.data.filter(
        (loan) => localDateKey(loan.returnDate) <= todayKey,
      );
      const lateLoans = overdue.data.filter(
        (loan) => loan.status === "OVERDUE",
      );
      setTodayLoans([...readyLoans, ...dueLoans, ...lateLoans]);
      setTodayReservations(
        reservations.data.filter(
          (reservation) =>
            localDateKey(reservation.reservationDate) <= todayKey,
        ),
      );
    } catch (error) {
      setTodayError(apiErrorMessage(error));
    } finally {
      setTodayLoading(false);
    }
  }

  useEffect(() => {
    void loadToday();
  }, []);

  useEffect(() => {
    const term = query.trim();
    setSelectedItemId(null);
    if (!term) {
      setSearchResults([]);
      setSearchError("");
      setSearchLoading(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      setSearchError("");
      try {
        const response = await api.get<DeskSearchResult[]>("/items/desk-search", {
          params: { q: term },
        });
        if (!cancelled) setSearchResults(response.data);
      } catch (error) {
        if (!cancelled) setSearchError(apiErrorMessage(error));
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  async function refreshSearch() {
    const term = query.trim();
    if (!term) return;
    try {
      const response = await api.get<DeskSearchResult[]>("/items/desk-search", {
        params: { q: term },
      });
      setSearchResults(response.data);
      if (
        selectedItemId !== null &&
        !response.data.some((result) => result.item.id === selectedItemId)
      ) {
        setSelectedItemId(null);
      }
    } catch (error) {
      setSearchError(apiErrorMessage(error));
    }
  }

  async function performAction(
    key: string,
    action: () => Promise<unknown>,
    message: string,
  ) {
    setBusyKey(key);
    setTodayError("");
    setSearchError("");
    setActionError("");
    setNotice("");
    try {
      await action();
      setNotice(message);
      await Promise.all([loadToday(), refreshSearch()]);
    } catch (error) {
      setActionError(apiErrorMessage(error));
    } finally {
      setBusyKey(null);
    }
  }

  const approve = (loan: Loan) =>
    performAction(
      `loan-${loan.id}`,
      () => api.patch(`/loans/${loan.id}/decide`, { action: "approve" }),
      `Request #${loan.id} approved.`,
    );

  function openCheckout(loan: Loan) {
    setCheckoutLoan(loan);
    setCheckoutVerified(false);
    setCheckoutCode("");
  }

  async function submitCheckout() {
    if (!checkoutLoan || !checkoutVerified || checkoutCode.length !== 6) return;
    const loan = checkoutLoan;
    setCheckoutLoan(null);
    setCheckoutVerified(false);
    setCheckoutCode("");
    await performAction(
      `loan-${loan.id}`,
      () =>
        api.patch(`/loans/${loan.id}/checkout`, {
          code: checkoutCode,
          identityConfirmed: true,
        }),
      `${loan.item.name} checked out to ${loan.user?.name}.`,
    );
  }

  async function submitReturn() {
    if (
      !returnLoan ||
      !returnIdentityVerified ||
      !returnConditionVerified ||
      returnCode.length !== 6
    ) return;
    const loan = returnLoan;
    setReturnLoan(null);
    setReturnNote("");
    setReturnOutcome("OK");
    setReturnIdentityVerified(false);
    setReturnConditionVerified(false);
    setReturnCode("");
    await performAction(
      `loan-${loan.id}`,
      () =>
        api.patch(`/loans/${loan.id}/return`, {
          code: returnCode,
          outcome: returnOutcome,
          note: returnNote || undefined,
          identityConfirmed: true,
          conditionConfirmed: true,
        }),
      `${loan.item.name} returned (${returnOutcome}).`,
    );
  }

  function openReservationPickup(reservation: Reservation) {
    setPickupReservation(reservation);
    setPickupCode("");
    setPickupVerified(false);
  }

  async function submitReservationPickup() {
    if (!pickupReservation || !pickupVerified || pickupCode.length !== 6) return;
    const reservation = pickupReservation;
    setPickupReservation(null);
    setPickupCode("");
    setPickupVerified(false);
    await performAction(
      `reservation-${reservation.id}`,
      () =>
        api.patch(`/reservations/${reservation.id}/pickup`, {
          code: pickupCode,
          identityConfirmed: true,
        }),
      `${reservation.item.name} picked up by ${reservation.user?.name}.`,
    );
  }

  function openReturn(loan: Loan) {
    setReturnLoan(loan);
    setReturnOutcome("OK");
    setReturnNote("");
    setReturnCode("");
    setReturnIdentityVerified(false);
    setReturnConditionVerified(false);
  }

  function renderLoan(loan: Loan) {
    return (
      <div
        key={loan.id}
        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
      >
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-800">
            {loan.item.name} <span className="font-normal">·</span>{" "}
            {loan.user?.name}
          </p>
          <p className="text-xs text-slate-500">
            {loan.item.code} · Qty {loan.quantity} · Due{" "}
            {formatDate(loan.returnDate)}
          </p>
          <Badge tone={loanStatusTone[loan.status] as never} className="mt-1">
            {loan.status}
          </Badge>
        </div>
        <LoanActions
          loan={loan}
          busy={busyKey === `loan-${loan.id}`}
          onApprove={(value) => void approve(value)}
          onCheckout={openCheckout}
          onReturn={openReturn}
        />
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Check-out / Return"
        description="At pickup or return, match the borrower’s school ID and one-time code to the exact record. Inspect returned equipment and record its condition."
      />
      {notice && (
        <div className="mb-4">
          <Alert tone="success" onDismiss={() => setNotice("")}>
            {notice}
          </Alert>
        </div>
      )}
      {actionError && (
        <div className="mb-4">
          <Alert tone="error">{actionError}</Alert>
        </div>
      )}

      <Card>
        <CardHeader title="Today" />
        {todayError && (
          <div className="p-4">
            <Alert tone="error">{todayError}</Alert>
          </div>
        )}
        {todayLoading ? (
          <div className="flex justify-center py-10 text-primary-800">
            <Spinner className="h-7 w-7" />
          </div>
        ) : todayLoans.length === 0 && todayReservations.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="Nothing needs attention today"
              hint="Approved pickups, due-today loans, and overdue loans will appear here."
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {todayReservations.map((reservation) => (
              <div
                key={`reservation-${reservation.id}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800">
                    {reservation.item.name}{" "}
                    <span className="font-normal">·</span>{" "}
                    {reservation.user?.name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {reservation.item.code} · Qty {reservation.quantity} ·
                    Pickup {formatDate(reservation.reservationDate)}
                    {reservation.pickupTime
                      ? ` at ${reservation.pickupTime}`
                      : ""}
                  </p>
                  <Badge tone="blue" className="mt-1">
                    Approved reservation
                  </Badge>
                </div>
                <Button
                  size="sm"
                  disabled={busyKey === `reservation-${reservation.id}`}
                  onClick={() => openReservationPickup(reservation)}
                >
                  {busyKey === `reservation-${reservation.id}`
                    ? "Processing..."
                    : "Mark picked up"}
                </Button>
              </div>
            ))}
            {todayLoans.map(renderLoan)}
          </div>
        )}
      </Card>

      <Card className="mt-6">
        <CardHeader
          title="Find an item or borrower"
          actions={
            <div className="w-full sm:w-auto sm:max-w-full sm:flex-none">
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={searchPlaceholder}
                aria-label="Search by item name, item code, or borrower name"
                style={{
                  width: `min(100%, ${searchPlaceholder.length + 4}ch)`,
                }}
              />
            </div>
          }
        />
        <div className="card-body space-y-4">
          {searchError && <Alert tone="error">{searchError}</Alert>}
          {searchLoading && (
            <div className="flex justify-center py-6 text-primary-800">
              <Spinner className="h-6 w-6" />
            </div>
          )}
          {!searchLoading && query.trim() && searchResults.length === 0 && (
            <EmptyState
              title="No matching items"
              hint="Try another item name, code, or borrower name."
            />
          )}
          {searchResults.length > 0 && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(220px,0.8fr),minmax(0,1.5fr)]">
              <div className="divide-y divide-slate-200 border border-slate-200">
                {searchResults.map(({ item, openLoans }) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedItemId(item.id)}
                    className={`flex w-full items-start justify-between gap-3 px-3 py-3 text-left transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-700 ${
                      selectedItemId === item.id
                        ? "bg-primary-50 text-primary-950"
                        : "text-slate-800"
                    }`}
                    aria-pressed={selectedItemId === item.id}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {item.name}
                      </span>
                      <span className="mt-0.5 block font-mono text-xs text-slate-500">
                        {item.code}
                      </span>
                    </span>
                    <Badge tone={openLoans.length ? "blue" : "gray"}>
                      {openLoans.length} open
                    </Badge>
                  </button>
                ))}
              </div>
              <div className="min-w-0 border border-slate-200">
                {selectedResult ? (
                  <>
                    <div className="border-b border-slate-200 px-4 py-3">
                      <h2 className="text-sm font-bold text-slate-800">
                        {selectedResult.item.name}
                      </h2>
                      <p className="font-mono text-xs text-slate-500">
                        {selectedResult.item.code}
                      </p>
                    </div>
                    {selectedResult.openLoans.length === 0 ? (
                      <div className="p-4">
                        <EmptyState
                          title="No open loans"
                          hint="This item has no pending, approved, borrowed, or overdue loans."
                        />
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200">
                        {selectedResult.openLoans.map(renderLoan)}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-4">
                    <EmptyState
                      title="Select an item"
                      hint="Its open loans and available desk actions will appear here."
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </Card>

      <Modal
        open={Boolean(pickupReservation)}
        onClose={() => setPickupReservation(null)}
        title="Verify reservation pickup"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPickupReservation(null)}>
              Cancel
            </Button>
            <Button
              disabled={
                !pickupVerified ||
                pickupCode.length !== 6 ||
                busyKey === `reservation-${pickupReservation?.id}`
              }
              onClick={() => void submitReservationPickup()}
            >
              Confirm pickup
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Ask the borrower to show the pickup code from My Reservations and
            match their school ID to this approved reservation.
          </p>
          <div className="border border-slate-200 p-3 text-sm">
            <p className="font-semibold text-slate-800">
              {pickupReservation?.user?.name}
            </p>
            <p className="mt-1 text-slate-600">
              {pickupReservation?.item.name} · {pickupReservation?.item.code} ·
              Qty {pickupReservation?.quantity}
            </p>
          </div>
          <Field label="Six-digit pickup code">
            <Input
              value={pickupCode}
              onChange={(event) => setPickupCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              aria-label="Six-digit pickup code"
            />
          </Field>
          <label
            htmlFor="reservation-borrower-verified"
            className="flex items-start gap-2 text-sm text-slate-700"
          >
            <input
              id="reservation-borrower-verified"
              type="checkbox"
              className="mt-1 h-4 w-4 rounded-none accent-primary-800"
              checked={pickupVerified}
              onChange={(event) => setPickupVerified(event.target.checked)}
            />
            I matched the borrower’s school ID to the name on this reservation.
          </label>
        </div>
      </Modal>

      <Modal
        open={Boolean(checkoutLoan)}
        onClose={() => setCheckoutLoan(null)}
        title="Verify borrower before checkout"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCheckoutLoan(null)}>
              Cancel
            </Button>
            <Button
              disabled={
                !checkoutVerified ||
                checkoutCode.length !== 6 ||
                busyKey === `loan-${checkoutLoan?.id}`
              }
              onClick={() => void submitCheckout()}
            >
              Confirm checkout
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Ask the borrower to present their school ID and match their name to
            this approved loan before handing over the equipment.
          </p>
          <div className="border border-slate-200 p-3 text-sm">
            <p className="font-semibold text-slate-800">
              {checkoutLoan?.user?.name}
            </p>
            <p className="mt-1 text-slate-600">
              {checkoutLoan?.item.name} · {checkoutLoan?.item.code} · Qty{" "}
              {checkoutLoan?.quantity}
            </p>
          </div>
            <Field label="Six-digit pickup code">
              <Input
                value={checkoutCode}
                onChange={(event) => setCheckoutCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                aria-label="Six-digit pickup code"
              />
            </Field>
          <label
            htmlFor="checkout-borrower-verified"
            className="flex items-start gap-2 text-sm text-slate-700"
          >
            <input
              id="checkout-borrower-verified"
              type="checkbox"
              className="mt-1 h-4 w-4 rounded-none accent-primary-800"
              checked={checkoutVerified}
              onChange={(event) => setCheckoutVerified(event.target.checked)}
            />
            I matched the borrower’s school ID to the name on this loan.
          </label>
        </div>
      </Modal>

      <Modal
        open={Boolean(returnLoan)}
        onClose={() => setReturnLoan(null)}
        title={`Process return #${returnLoan?.id ?? ""}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setReturnLoan(null)}>
              Cancel
            </Button>
            <Button
              variant="success"
              disabled={
                !returnIdentityVerified ||
                !returnConditionVerified ||
                returnCode.length !== 6 ||
                busyKey === `loan-${returnLoan?.id}`
              }
              onClick={() => void submitReturn()}
            >
              Confirm return
            </Button>
          </>
        }
      >
        <div className="mb-4 border border-slate-200 p-3 text-sm">
          <p className="font-semibold text-slate-800">
            {returnLoan?.item.name} · {returnLoan?.item.code}
          </p>
          <p className="mt-1 text-slate-600">
            Borrower: {returnLoan?.user?.name}
          </p>
        </div>
        <Field label="Six-digit return code">
          <Input
            value={returnCode}
            onChange={(event) => setReturnCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            aria-label="Six-digit return code"
          />
        </Field>
        <Field label="Return outcome">
          <Select
            value={returnOutcome}
            onChange={(event) => setReturnOutcome(event.target.value)}
          >
            <option value="OK">OK - no issues</option>
            <option value="DAMAGED">Damaged</option>
            <option value="LOST">Lost (remove from inventory)</option>
          </Select>
        </Field>
        <Field label="Note (optional)">
          <Textarea
            value={returnNote}
            onChange={(event) => setReturnNote(event.target.value)}
            placeholder="Details about the return or damage..."
          />
        </Field>
        <label
          htmlFor="return-borrower-verified"
          className="mt-4 flex items-start gap-2 text-sm text-slate-700"
        >
          <input
            id="return-borrower-verified"
            type="checkbox"
            className="mt-1 h-4 w-4 rounded-none accent-primary-800"
            checked={returnIdentityVerified}
            onChange={(event) => setReturnIdentityVerified(event.target.checked)}
          />
          I matched the borrower’s school ID to the name on this loan.
        </label>
        <label
          htmlFor="return-condition-verified"
          className="mt-4 flex items-start gap-2 text-sm text-slate-700"
        >
          <input
            id="return-condition-verified"
            type="checkbox"
            className="mt-1 h-4 w-4 rounded-none accent-primary-800"
            checked={returnConditionVerified}
            onChange={(event) => setReturnConditionVerified(event.target.checked)}
          />
          I matched the returned item to this loan and checked its condition.
        </label>
      </Modal>
    </>
  );
}
