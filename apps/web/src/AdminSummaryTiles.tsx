import type { ReactNode } from "react";

export type AdminSummaryMetric = {
  label: string;
  value: string | number;
  icon: ReactNode;
  tone?: "blue" | "violet";
};

export function AdminSummaryTiles({ label, metrics }: { label: string; metrics: AdminSummaryMetric[] }) {
  return <div className="people-metrics admin-summary-metrics" aria-label={label}>
    {metrics.map((metric) => <article className="people-metric" key={metric.label}>
      <span className={`people-metric-icon${metric.tone ? ` people-metric-icon-${metric.tone}` : ""}`}>{metric.icon}</span>
      <span><small>{metric.label}</small><strong>{metric.value}</strong></span>
    </article>)}
  </div>;
}
