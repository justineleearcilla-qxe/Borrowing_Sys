import type { SupportConcernCategory, SupportConcernStatus } from "../types";

export const concernStatusOptions: Array<{
  value: SupportConcernStatus;
  label: string;
}> = [
  { value: "NEW", label: "New" },
  { value: "IN_REVIEW", label: "In review" },
  { value: "WAITING_ON_USER", label: "Waiting on user" },
  { value: "RESOLVED", label: "Resolved" },
];

export const concernCategoryOptions: Array<{
  value: SupportConcernCategory;
  label: string;
}> = [
  { value: "ACCOUNT", label: "Account access" },
  { value: "BORROWING", label: "Borrowing or reservation" },
  { value: "EQUIPMENT", label: "Equipment" },
  { value: "OTHER", label: "Other" },
];

export function concernStatusLabel(status: SupportConcernStatus): string {
  return concernStatusOptions.find((option) => option.value === status)?.label ?? status;
}

export function concernStatusTone(
  status: SupportConcernStatus,
): "blue" | "yellow" | "purple" | "green" {
  switch (status) {
    case "NEW":
      return "blue";
    case "IN_REVIEW":
      return "yellow";
    case "WAITING_ON_USER":
      return "purple";
    case "RESOLVED":
      return "green";
  }
}

export function concernCategoryLabel(category: SupportConcernCategory): string {
  return concernCategoryOptions.find((option) => option.value === category)?.label ?? category;
}
