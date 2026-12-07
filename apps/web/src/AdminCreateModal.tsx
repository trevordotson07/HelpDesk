import type { ReactNode } from "react";
import { useId } from "react";
import { X } from "lucide-react";

export function AdminCreateModal({
  title,
  description,
  eyebrow = "ORGANIZATION",
  onClose,
  children,
  size = "standard",
  busy = false,
}: {
  title: string;
  description: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  size?: "standard" | "wide";
  busy?: boolean;
}) {
  const titleId = useId();

  return <div
    className="modal-backdrop admin-create-backdrop"
    role="presentation"
    onMouseDown={(event) => {
      if (!busy && event.target === event.currentTarget) onClose();
    }}
    onKeyDown={(event) => {
      if (!busy && event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }}
  >
    <section className={`request-modal admin-create-modal admin-create-modal-${size}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="modal-header">
        <div><span className="modal-kicker">{eyebrow}</span><h2 id={titleId}>{title}</h2><p>{description}</p></div>
        <button type="button" className="icon-button modal-close" onClick={onClose} disabled={busy} aria-label={`Close ${title.toLowerCase()} form`}><X size={18} /></button>
      </div>
      {children}
    </section>
  </div>;
}
