import type { ReactNode } from "react";
import { useEffect, useId, useRef } from "react";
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
  const dialogRef = useRef<HTMLElement>(null);
  const previousFocus = useRef(typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      (dialog.querySelector<HTMLElement>("[autofocus]") ?? dialog.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']") ?? dialog).focus();
    }
    return () => { if (previousFocus.current?.isConnected) previousFocus.current.focus(); };
  }, []);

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
      if (event.key === "Tab" && dialogRef.current) {
        const controls = [...dialogRef.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled):not([type='hidden']), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])")].filter((element) => element.getClientRects().length > 0);
        if (!controls.length) { event.preventDefault(); dialogRef.current.focus(); return; }
        const first = controls[0]!;
        const last = controls[controls.length - 1]!;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }}
  >
    <section ref={dialogRef} tabIndex={-1} className={`request-modal admin-create-modal admin-create-modal-${size}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="modal-header">
        <div><span className="modal-kicker">{eyebrow}</span><h2 id={titleId}>{title}</h2><p>{description}</p></div>
        <button type="button" className="icon-button modal-close" onClick={onClose} disabled={busy} aria-label={`Close ${title.toLowerCase()} form`}><X size={18} /></button>
      </div>
      {children}
    </section>
  </div>;
}
