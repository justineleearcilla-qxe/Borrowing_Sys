import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { Item } from "../types";
import { conditionTone, formatDate, itemStatusTone, toDateInput } from "../lib/format";
import { useCart } from "../context/CartContext";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from "../components/ui";
import { CategoryIcon } from "../components/CategoryIcon";
import { Icon } from "../components/Icon";

interface WindowAvailability {
  totalQuantity: number;
  heldQuantity: number;
  availableQuantity: number;
  pendingHoldDays: number;
}

function useWindowAvailability(
  itemId: string | undefined,
  start: string,
  end: string,
  refresh: number,
) {
  const [availability, setAvailability] = useState<WindowAvailability | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!itemId || !start || !end || end <= start) {
      setAvailability(null);
      setLoading(false);
      setError("");
      return;
    }

    let cancelled = false;
    setAvailability(null);
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      api
        .get<WindowAvailability>(`/items/${itemId}/availability`, {
          params: { start, end },
        })
        .then((response) => {
          if (!cancelled) setAvailability(response.data);
        })
        .catch((cause) => {
          if (!cancelled) setError(apiErrorMessage(cause));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [itemId, start, end, refresh]);

  return { availability, loading, error };
}

export default function ItemDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [item, setItem] = useState<Item | null>(null);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const today = toDateInput(new Date());
  const tomorrow = toDateInput(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const [form, setForm] = useState({
    quantity: "1",
    purpose: "",
    dateNeeded: tomorrow,
    returnDate: "",
  });
  const [availabilityRefresh, setAvailabilityRefresh] = useState(0);
  const { add: addToCart, has: inCart } = useCart();
  const borrowWindow = useWindowAvailability(
    id,
    form.dateNeeded,
    form.returnDate,
    availabilityRefresh,
  );

  useEffect(() => {
    if (!borrowWindow.availability) return;
    const maxQuantity = Math.max(
      1,
      Math.min(
        item?.totalQuantity ?? 1,
        borrowWindow.availability.availableQuantity,
      ),
    );
    setForm((current) =>
      Number(current.quantity) > maxQuantity
        ? { ...current, quantity: String(maxQuantity) }
        : current,
    );
  }, [borrowWindow.availability, item?.totalQuantity]);

  useEffect(() => {
    let cancelled = false;
    api
      .get<Item>(`/items/${id}`)
      .then((res) => !cancelled && setItem(res.data))
      .catch((e) => !cancelled && setError(apiErrorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const borrowable = useMemo(
    () =>
      Boolean(user) &&
      !user?.isBlacklisted &&
      item?.status === "AVAILABLE",
    [user, item],
  );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    setSuccess("");
    if (
      borrowWindow.availability &&
      Number(form.quantity) > borrowWindow.availability.availableQuantity
    ) {
      setFormError(
        `Only ${borrowWindow.availability.availableQuantity} unit(s) are available for those dates.`,
      );
      return;
    }
    setBusy(true);
    try {
      await api.post("/loans", {
        itemId: Number(id),
        quantity: Number(form.quantity),
        purpose: form.purpose,
        dateNeeded: form.dateNeeded,
        returnDate: form.returnDate || form.dateNeeded,
      });
      setSuccess("Request submitted. You can track its status under My Loans.");
      setAvailabilityRefresh((version) => version + 1);
      setForm({
        quantity: "1",
        purpose: "",
        dateNeeded: tomorrow,
        returnDate: "",
      });
    } catch (err) {
      setFormError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Alert tone="error">{error}</Alert>;
  if (!item)
    return (
      <div className="flex justify-center py-20 text-primary-800">
        <Spinner className="h-8 w-8" />
      </div>
    );

  const specs: Array<[string, string]> = [
    ["Item code", item.code],
    ["Category", item.category.name],
    ["Department", item.department ?? "-"],
    ["Total quantity", String(item.totalQuantity)],
    ["Available now", String(item.availableQuantity)],
    ...(item.availableQuantity === 0 && item.nextAvailableDate
      ? ([["Next available", formatDate(item.nextAvailableDate)]] as Array<
          [string, string]
        >)
      : []),
  ];

  return (
    <>
      <PageHeader
        title={item.name}
        description={item.description ?? undefined}
        actions={
          <Link to="/catalog">
            <Button variant="secondary">Back to catalog</Button>
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card overflow="hidden">
          <div
            className={`flex h-56 items-center justify-center ${item.availableQuantity === 0 ? "bg-slate-100" : "bg-primary-50"} text-primary-300`}
          >
            {item.imageUrl ? (
              <img
                src={item.imageUrl}
                alt={item.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <CategoryIcon slug={item.category.slug} className="h-20 w-20" />
            )}
          </div>
          <div className="p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap gap-2">
              <Badge tone={itemStatusTone[item.status] as never}>
                {item.status}
              </Badge>
              <Badge tone={conditionTone[item.condition] as never}>
                Condition: {item.condition}
              </Badge>
              {item.status === "AVAILABLE" && (
                <Badge tone={item.availableQuantity > 0 ? "green" : "red"}>
                  {item.availableQuantity > 0
                    ? `${item.availableQuantity} available now`
                    : "None available now"}
                </Badge>
              )}
            </div>
            <dl className="divide-y divide-slate-200 border border-slate-200">
              {specs.map(([k, v]) => (
                <div
                  key={k}
                  className="flex justify-between gap-4 px-3 py-2 text-sm"
                >
                  <dt className="font-semibold text-slate-500">{k}</dt>
                  <dd className="text-right text-slate-800">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Card>

        <Card>
          <CardHeader title="Borrow Request" />
          <div className="card-body space-y-4">
            {!user && (
              <>
                <Alert tone="info">
                  Please sign in to submit a borrow request.
                </Alert>
                <Link to="/login" className="inline-block">
                  <Button>Sign in to borrow</Button>
                </Link>
              </>
            )}
            {user?.isBlacklisted && (
              <Alert tone="error">
                Your borrowing privileges are suspended. Contact the equipment
                office.
              </Alert>
            )}
            {user && !borrowable && !user.isBlacklisted && (
              <Alert tone="warning">
                This item is currently unavailable for borrowing.
              </Alert>
            )}

            {borrowable && (
              <>
                {formError && <Alert tone="error">{formError}</Alert>}
                {success && <Alert tone="success">{success}</Alert>}
                <form onSubmit={onSubmit} className="space-y-4">
                  <Field label="Quantity">
                    <Select
                      value={form.quantity}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, quantity: e.target.value }))
                      }
                    >
                      {Array.from(
                        {
                          length: Math.max(
                            1,
                            Math.min(
                              item.totalQuantity,
                              borrowWindow.availability?.availableQuantity ??
                                item.totalQuantity,
                            ),
                          ),
                        },
                        (_, i) => i + 1,
                      ).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Purpose">
                    <Textarea
                      value={form.purpose}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, purpose: e.target.value }))
                      }
                      placeholder="Briefly describe what you need this for..."
                      required
                      minLength={5}
                    />
                  </Field>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="Date needed">
                      <Input
                        type="date"
                        min={today}
                        value={form.dateNeeded}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, dateNeeded: e.target.value }))
                        }
                        required
                      />
                    </Field>
                    <Field label="Return date">
                      <Input
                        type="date"
                        min={form.dateNeeded || today}
                        value={form.returnDate}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, returnDate: e.target.value }))
                        }
                        required
                      />
                    </Field>
                  </div>
                  <p
                    className="border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700"
                    role="status"
                    aria-live="polite"
                  >
                    {borrowWindow.loading
                      ? "Checking availability for these dates..."
                      : borrowWindow.error
                        ? `Date availability could not be checked: ${borrowWindow.error} The server will still verify capacity when you submit.`
                        : borrowWindow.availability
                          ? `${borrowWindow.availability.availableQuantity} of ${borrowWindow.availability.totalQuantity} unit(s) are available for these dates. Pending requests hold capacity for ${borrowWindow.availability.pendingHoldDays} days.`
                          : "Choose a return date after the date needed to check availability."}
                  </p>
                  <Button
                    type="submit"
                    className="w-full"
                    disabled={
                      busy ||
                      borrowWindow.loading ||
                      (!borrowWindow.availability && !borrowWindow.error) ||
                      (borrowWindow.availability !== null &&
                        Number(form.quantity) >
                          borrowWindow.availability.availableQuantity)
                    }
                  >
                    {busy ? "Submitting..." : "Submit request"}
                  </Button>
                  {borrowable && !inCart(item.id) && (
                    <Button
                      variant="secondary"
                      className="w-full"
                      onClick={() => addToCart(item)}
                    >
                      <Icon name="cart" className="h-4 w-4" />
                      Add to cart
                    </Button>
                  )}
                  {borrowable && inCart(item.id) && (
                    <p className="text-xs text-emerald-700">
                      This item is already in your cart.
                    </p>
                  )}
                  <p className="text-xs text-slate-400">
                    Requests go to the equipment desk for approval. You will be
                    notified of the decision. Availability is rechecked when
                    the request is submitted.
                  </p>
                </form>
              </>
            )}
          </div>
        </Card>

      </div>
    </>
  );
}
