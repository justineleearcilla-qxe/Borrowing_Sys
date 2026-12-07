import { formatDateTime } from "../lib/format";
import type { SupportMessage } from "../types";

export default function SupportConversation({
  messages,
  currentUserId,
}: {
  messages: SupportMessage[];
  currentUserId: number;
}) {
  return (
    <div className="space-y-3" aria-label="Concern conversation">
      {messages.map((message) => {
        const isCurrentUser = message.authorId === currentUserId;
        const author =
          message.author.role === "ADMIN" ? "Equipment desk" : message.author.name;
        return (
          <div
            key={message.id}
            className={`flex ${isCurrentUser ? "justify-end" : "justify-start"}`}
          >
            <article
              className={`max-w-3xl rounded-xl border px-4 py-3 ${
                isCurrentUser
                  ? "border-primary-200 bg-primary-50"
                  : "border-slate-200 bg-slate-50"
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="text-xs font-semibold text-slate-700">{author}</p>
                <time
                  className="text-[11px] text-slate-500"
                  dateTime={message.createdAt}
                >
                  {formatDateTime(message.createdAt)}
                </time>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">
                {message.body}
              </p>
            </article>
          </div>
        );
      })}
    </div>
  );
}
