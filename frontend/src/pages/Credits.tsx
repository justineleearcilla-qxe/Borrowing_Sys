import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";
import type { CreditsSummary, CreditTier } from "../types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Spinner,
  StatCard,
} from "../components/ui";
import { Icon } from "../components/Icon";

const toneFill: Record<CreditTier["tone"], string> = {
  green: "bg-emerald-500",
  blue: "bg-blue-500",
  yellow: "bg-amber-500",
  red: "bg-red-500",
  gray: "bg-slate-400",
};

export default function Credits() {
  const [summary, setSummary] = useState<CreditsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<CreditsSummary>("/credits/mine")
      .then((res) => setSummary(res.data))
      .catch((e) => setError(apiErrorMessage(e)))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-primary-800">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader title="Borrowing Credits" />
        <Alert tone="error">{error}</Alert>
      </>
    );
  }

  if (!summary) {
    return (
      <EmptyState
        title="No credit record yet"
        hint="Your score appears after your first borrow request."
      />
    );
  }

  const { credits, tier, stats, canBorrow, suspendBelow, penaltyPoints } = summary;

  return (
    <>
      <PageHeader
        title="Borrowing Credits"
        description="On-time returns keep your account eligible for automatic approvals."
        actions={
          <Link to="/catalog">
            <Button variant="secondary">
              <Icon name="arrow-left" className="h-4 w-4" />
              Browse equipment
            </Button>
          </Link>
        }
      />

      {!canBorrow && (
        <div className="mb-4">
          <Alert tone="error">
            Your borrowing privileges are suspended (below {suspendBelow} credits or
            blacklisted). Return overdue items or contact the equipment desk.
          </Alert>
        </div>
      )}

      <Card className="mb-6">
        <CardHeader
          title="Credit Score"
          actions={
            <Badge tone={tier.tone}>
              {tier.label} ({tier.min}-{tier.max})
            </Badge>
          }
        />
        <div className="card-body space-y-4">
          <div className="flex items-baseline justify-between">
            <p className="text-3xl font-bold text-slate-900">
              {credits} <span className="text-base font-normal text-slate-500">/ 100</span>
            </p>
            <p className="text-xs text-slate-500">
              {penaltyPoints} penalty {penaltyPoints === 1 ? "point" : "points"}
            </p>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full transition-all ${toneFill[tier.tone]}`}
              style={{ width: `${Math.max(0, Math.min(100, credits))}%` }}
            />
          </div>
          <p className="text-sm text-slate-600">{tier.description}</p>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Total Requests" value={stats.totalLoans} />
        <StatCard label="On-time Returns" value={stats.onTimeReturns} tone="green" />
        <StatCard
          label="Overdue / Late"
          value={stats.overdueCount + stats.lateReturns}
          tone={stats.overdueCount + stats.lateReturns > 0 ? "red" : "default"}
        />
      </div>
    </>
  );
}
