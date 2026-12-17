import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

export default function PageTitle({
  title,
  subtitle,
  actions,
  back,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  back?: ReactNode;
}) {
  return (
    <header className="page-heading">
      {back && <div className="page-heading-toolbar">
        <div className="page-heading-back"><span className="page-back-icon"><ArrowLeft size={16} aria-hidden="true" /></span>{back}</div>
      </div>}
      <div className="page-heading-main">
        <div className="page-heading-copy">
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {actions && <div className="page-heading-actions">{actions}</div>}
      </div>
    </header>
  );
}
