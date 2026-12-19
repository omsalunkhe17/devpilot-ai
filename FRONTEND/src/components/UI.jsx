import { useEffect, useState } from "react";
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconCheckCircle,
  IconEye,
  IconEyeOff,
  IconInfo,
  IconSpinner,
  IconX,
} from "./Icons.jsx";

/* -------------------------------- Button -------------------------------- */
const buttonVariants = {
  primary:
    "bg-[#4F46E5] text-white border border-transparent hover:bg-[#4338CA] shadow-dp-xs active:scale-[0.99]",
  secondary:
    "bg-surface text-ink border border-line hover:bg-subtle hover:border-line-strong shadow-dp-xs",
  ghost:
    "bg-transparent text-ink-secondary border border-transparent hover:bg-subtle hover:text-ink",
  danger:
    "bg-[#DC2626] text-white border border-transparent hover:bg-[#B91C1C] shadow-dp-xs",
  "danger-soft":
    "bg-[#FEF2F2] text-[#DC2626] border border-[#FECACA] hover:bg-[#FEE2E2] dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25 dark:hover:bg-red-500/20",
  teal:
    "bg-[#0D9488] text-white border border-transparent hover:bg-[#0F766E] shadow-dp-xs",
};

const buttonSizes = {
  xs: "h-7 px-2.5 text-xs rounded-md gap-1.5",
  sm: "h-8 px-3 text-xs font-medium rounded-lg gap-1.5",
  md: "h-9.5 px-4 text-sm font-medium rounded-lg gap-2",
  lg: "h-11 px-5 text-sm font-medium rounded-xl gap-2",
  icon: "h-8 w-8 rounded-lg p-0",
  "icon-sm": "h-7 w-7 rounded-md p-0",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  className = "",
  children,
  disabled,
  type = "button",
  ...rest
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center font-medium transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-55 ${buttonVariants[variant] || buttonVariants.secondary} ${buttonSizes[size] || buttonSizes.md} ${className}`}
      {...rest}
    >
      {loading && <IconSpinner className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}

/* --------------------------------- Badge -------------------------------- */
const badgeVariants = {
  neutral: "bg-subtle text-ink-secondary border-line",
  indigo:
    "bg-[var(--brand-soft)] text-[var(--brand-text)] border-[var(--brand-border)]",
  blue: "bg-[var(--blue-soft)] text-[var(--blue-text)] border-[var(--blue-border)]",
  teal: "bg-[var(--teal-soft)] text-[var(--teal-text)] border-[var(--teal-border)]",
  success:
    "bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0] dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/25",
  warning:
    "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A] dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/25",
  error:
    "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA] dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/25",
};

export function Badge({
  variant = "neutral",
  dot = false,
  pulse = false,
  className = "",
  children,
}) {
  const dotColors = {
    neutral: "bg-slate-400",
    indigo: "bg-[#4F46E5] dark:bg-[#818CF8]",
    blue: "bg-[#2563EB] dark:bg-[#60A5FA]",
    teal: "bg-[#0D9488] dark:bg-[#2DD4BF]",
    success: "bg-[#16A34A] dark:bg-emerald-400",
    warning: "bg-[#D97706] dark:bg-amber-400",
    error: "bg-[#DC2626] dark:bg-red-400",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${badgeVariants[variant] || badgeVariants.neutral} ${className}`}
    >
      {dot && (
        <span
          className={`h-1.5 w-1.5 rounded-full ${dotColors[variant] || dotColors.neutral} ${pulse ? "animate-pulse" : ""}`}
        />
      )}
      {children}
    </span>
  );
}

/* --------------------------------- Alert -------------------------------- */
const alertStyles = {
  success: {
    box: "bg-[#F0FDF4] border-[#BBF7D0] text-[#166534] dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-300",
    Icon: IconCheckCircle,
  },
  error: {
    box: "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B] dark:bg-red-500/10 dark:border-red-500/25 dark:text-red-300",
    Icon: IconAlertCircle,
  },
  warning: {
    box: "bg-[#FFFBEB] border-[#FDE68A] text-[#92400E] dark:bg-amber-500/10 dark:border-amber-500/25 dark:text-amber-200",
    Icon: IconAlertTriangle,
  },
  info: {
    box: "bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF] dark:bg-blue-500/10 dark:border-blue-500/25 dark:text-blue-200",
    Icon: IconInfo,
  },
};

export function Alert({
  variant = "info",
  children,
  className = "",
  role,
  onDismiss,
}) {
  const { box, Icon } = alertStyles[variant] || alertStyles.info;
  return (
    <div
      role={role || (variant === "error" ? "alert" : "status")}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm leading-5 animate-dp-fade ${box} ${className}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0 opacity-90" />
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="ml-1 shrink-0 rounded-md p-0.5 opacity-70 transition hover:opacity-100"
        >
          <IconX className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/* ----------------------------- Form Controls ---------------------------- */
export const inputBaseClasses =
  "w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted transition-colors duration-150 outline-none hover:border-line-strong focus:border-[#4F46E5] focus:ring-2 focus:ring-[#4F46E5]/15 disabled:cursor-not-allowed disabled:bg-subtle disabled:opacity-65";

export function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  required,
  minLength,
  disabled,
  autoComplete,
  className = "",
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
        minLength={minLength}
        disabled={disabled}
        autoComplete={autoComplete}
        className={`${inputBaseClasses} pr-10 ${className}`}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        disabled={disabled}
        aria-label={visible ? "Hide password" : "Show password"}
        tabIndex={0}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-xl text-ink-muted transition hover:text-ink disabled:opacity-50"
      >
        {visible ? (
          <IconEyeOff className="h-4 w-4" />
        ) : (
          <IconEye className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}

/* --------------------------------- Modal -------------------------------- */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = "max-w-md",
}) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px] animate-dp-fade"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`dp-scroll max-h-[calc(100dvh-2rem)] w-full ${maxWidth} overflow-y-auto rounded-2xl border border-line bg-elevated p-5 shadow-dp-lg animate-dp-modal sm:p-6`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-ink">{title}</h3>
            {description && (
              <p className="mt-1.5 text-sm leading-5 text-ink-secondary">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-subtle hover:text-ink"
          >
            <IconX className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger",
  loading = false,
}) {
  return (
    <Modal open={open} onClose={loading ? undefined : onClose} title={title} description={description}>
      <div className="flex flex-col-reverse justify-end gap-2.5 sm:flex-row">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button variant={variant} onClick={onConfirm} loading={loading}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

function RenameDialogForm({
  onClose,
  onSubmit,
  initialValue,
  maxLength,
  loading,
  label = "Conversation title",
  placeholder = "Enter a descriptive title",
  emptyError = "Title cannot be empty.",
  submitLabel = "Save title",
}) {
  const [value, setValue] = useState(initialValue);
  const [validationError, setValidationError] = useState("");

  const handleFormSubmit = (e) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setValidationError(emptyError);
      return;
    }
    if (trimmed.length > maxLength) {
      setValidationError(`Cannot exceed ${maxLength} characters.`);
      return;
    }
    onSubmit?.(trimmed);
  };

  return (
    <form onSubmit={handleFormSubmit} className="space-y-4">
      <div>
        <label
          htmlFor="rename-dialog-input"
          className="mb-1.5 block text-sm font-medium text-ink"
        >
          {label}
        </label>
        <input
          id="rename-dialog-input"
          type="text"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (validationError) setValidationError("");
          }}
          maxLength={maxLength}
          autoFocus
          className={inputBaseClasses}
          placeholder={placeholder}
        />
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className="text-[#DC2626] dark:text-red-400">
            {validationError}
          </span>
          <span className="text-ink-muted">
            {value.length}/{maxLength}
          </span>
        </div>
      </div>

      <div className="flex flex-col-reverse justify-end gap-2.5 sm:flex-row">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={loading}
          disabled={!value.trim()}
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function RenameDialog({
  open,
  onClose,
  onSubmit,
  initialValue = "",
  title = "Rename conversation",
  label = "Conversation title",
  placeholder = "Enter a descriptive title",
  emptyError = "Chat title cannot be empty.",
  submitLabel = "Save title",
  maxLength = 80,
  loading = false,
}) {
  return (
    <Modal open={open} onClose={loading ? undefined : onClose} title={title}>
      {open && (
        <RenameDialogForm
          key={`${title}-${initialValue}`}
          onClose={onClose}
          onSubmit={onSubmit}
          initialValue={initialValue}
          label={label}
          placeholder={placeholder}
          emptyError={emptyError}
          submitLabel={submitLabel}
          maxLength={maxLength}
          loading={loading}
        />
      )}
    </Modal>
  );
}

/* ------------------------------- Skeleton ------------------------------- */
export function Skeleton({ className = "" }) {
  return <div className={`dp-skeleton rounded-lg ${className}`} aria-hidden="true" />;
}

/* ------------------------------ EmptyState ------------------------------ */
export function EmptyState({ icon, title, description, action, className = "" }) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong bg-surface/60 px-6 py-12 text-center ${className}`}
    >
      {icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-subtle text-ink-secondary">
          {icon}
        </div>
      )}
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-md text-sm leading-5 text-ink-secondary">
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
