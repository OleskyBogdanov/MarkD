import { AlertCircle, CheckCircle2, LoaderCircle } from 'lucide-react';
import type { OperationState } from '../useDocumentSession';
import './operation-toast.css';

export const OperationToast = ({ operation }: { operation: OperationState }) => {
  const isIdle = operation.kind === 'idle';
  const icon = isIdle
    ? null
    : operation.kind === 'success'
      ? <CheckCircle2 size={17} aria-hidden="true" />
      : operation.kind === 'error'
        ? <AlertCircle size={17} aria-hidden="true" />
        : <LoaderCircle className="spin" size={17} aria-hidden="true" />;

  return (
    <div
      className={isIdle ? 'sr-only' : `status-toast status-${operation.kind}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {icon}
      <span>{operation.message}</span>
    </div>
  );
};
