import { type ReactNode, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Search, X, AlertCircle, CheckCircle2, Info, Inbox } from 'lucide-react';

/**
 * RADMUX xAI-Inspired Dark-First Design System Primitives
 * - Primary background: #090A0D
 * - Secondary background: #101216
 * - Elevated surface: #171A20
 * - Subtle surface: #1D2128
 * - Crisp hairline borders: rgba(255, 255, 255, 0.09)
 * - Full RTL Persian support & tabular numerals
 */

export function PageTransition(props: {
  readonly idKey: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <motion.div
      key={props.idKey}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className={props.className}
    >
      {props.children}
    </motion.div>
  );
}

export function PageHeader(props: {
  readonly title: string;
  readonly subtitle?: string;
  readonly metaItems?: readonly string[];
  readonly actions?: ReactNode;
}) {
  const { title, subtitle, metaItems, actions } = props;
  return (
    <header className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-white/[0.09]">
      <div className="space-y-1 min-w-0">
        {metaItems && metaItems.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#737A87] tabular-nums">
            {metaItems.map((item, index) => (
              <span key={item} className="inline-flex items-center gap-1.5">
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{item}</span>
              </span>
            ))}
          </div>
        ) : null}
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#F5F6F8]">
          {title}
        </h1>
        {subtitle ? (
          <p className="text-xs sm:text-sm text-[#A2A7B2] max-w-3xl leading-relaxed">
            {subtitle}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      ) : null}
    </header>
  );
}

export interface MetricStripItem {
  readonly id: string;
  readonly label: string;
  readonly value: string | number;
  readonly subtext?: string;
  readonly tone?: 'default' | 'brand' | 'success' | 'warning' | 'danger';
  readonly onClick?: () => void;
}

export function MetricStrip(props: { readonly items: readonly MetricStripItem[] }) {
  const { items } = props;
  return (
    <section
      aria-label="شاخص‌های کلیدی عملکرد"
      className="bg-[#171A20] border border-white/[0.09] rounded-xl overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-white/[0.08]"
    >
      {items.map((item) => {
        const valueColor =
          item.tone === 'brand'
            ? 'text-[#60A5FA]'
            : item.tone === 'success'
              ? 'text-emerald-400'
              : item.tone === 'warning'
                ? 'text-amber-400'
                : item.tone === 'danger'
                  ? 'text-rose-400'
                  : 'text-[#F5F6F8]';

        const content = (
          <div className="p-4 sm:p-5 flex flex-col justify-between h-full text-right transition-colors">
            <span className="text-xs font-medium text-[#A2A7B2]">{item.label}</span>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span
                className={`text-2xl sm:text-[28px] font-semibold tracking-tight tabular-nums ${valueColor}`}
              >
                {item.value}
              </span>
            </div>
            {item.subtext ? (
              <span className="mt-1.5 text-[11px] text-[#737A87] tabular-nums leading-normal">
                {item.subtext}
              </span>
            ) : null}
          </div>
        );

        if (item.onClick) {
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="w-full text-right hover:bg-[#1D2128] transition-colors cursor-pointer focus:outline-none"
            >
              {content}
            </button>
          );
        }

        return <div key={item.id}>{content}</div>;
      })}
    </section>
  );
}

export function SurfacePanel(props: {
  readonly title?: string;
  readonly subtitle?: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
  readonly noPadding?: boolean;
}) {
  const { title, subtitle, actions, children, className = '', noPadding = false } = props;
  return (
    <section
      className={`bg-[#171A20] border border-white/[0.09] rounded-xl overflow-hidden ${className}`}
    >
      {title || actions ? (
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {title ? (
              <h2 className="text-sm font-semibold text-[#F5F6F8]">{title}</h2>
            ) : null}
            {subtitle ? (
              <p className="text-xs text-[#A2A7B2] mt-0.5">{subtitle}</p>
            ) : null}
          </div>
          {actions ? <div className="flex items-center gap-2 shrink-0">{actions}</div> : null}
        </div>
      ) : null}
      <div className={noPadding ? '' : 'p-5'}>{children}</div>
    </section>
  );
}

export function SegmentedControl<T extends string>(props: {
  readonly ariaLabel: string;
  readonly value: T;
  readonly onChange: (next: T) => void;
  readonly options: readonly {
    readonly id: T;
    readonly label: string;
    readonly count?: number;
  }[];
  readonly size?: 'sm' | 'md';
}) {
  const { ariaLabel, value, onChange, options, size = 'md' } = props;
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#101216] border border-white/[0.09]"
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`${
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'
            } font-medium rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
              active
                ? 'bg-[#1D2128] text-[#F5F6F8] border border-white/[0.09] shadow-xs'
                : 'text-[#A2A7B2] hover:text-[#F5F6F8]'
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' ? (
              <span
                className={`mr-1.5 text-[11px] ${
                  active ? 'text-[#60A5FA] font-semibold' : 'text-[#737A87]'
                }`}
              >
                {opt.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function SearchInput(props: {
  readonly id?: string;
  readonly value: string;
  readonly onChange: (val: string) => void;
  readonly placeholder: string;
  readonly className?: string;
}) {
  const { id, value, onChange, placeholder, className = '' } = props;
  return (
    <div className={`relative flex items-center ${className}`}>
      <Search
        className="w-4 h-4 text-[#737A87] absolute right-3 pointer-events-none"
        aria-hidden="true"
      />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-white/[0.09] bg-[#101216] pr-9 pl-8 py-1.5 text-xs text-[#F5F6F8] placeholder:text-[#737A87] focus:border-[#3B82F6] focus:outline-none transition-colors"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="پاک کردن جستجو"
          className="absolute left-2.5 text-[#737A87] hover:text-[#F5F6F8] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export function StatusDotText(props: {
  readonly label: string;
  readonly tone?: 'neutral' | 'brand' | 'success' | 'warning' | 'danger';
}) {
  const { label, tone = 'neutral' } = props;
  const dotClass =
    tone === 'brand'
      ? 'bg-[#3B82F6]'
      : tone === 'success'
        ? 'bg-emerald-400'
        : tone === 'warning'
          ? 'bg-amber-400'
          : tone === 'danger'
            ? 'bg-rose-400'
            : 'bg-[#737A87]';

  const textClass =
    tone === 'brand'
      ? 'text-[#60A5FA]'
      : tone === 'success'
        ? 'text-emerald-400'
        : tone === 'warning'
          ? 'text-amber-400'
          : tone === 'danger'
            ? 'text-rose-400'
            : 'text-[#A2A7B2]';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${textClass}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function InlineFeedbackBanner(props: {
  readonly message: string;
  readonly tone?: 'success' | 'warning' | 'danger' | 'info';
  readonly onDismiss?: () => void;
}) {
  const { message, tone = 'info', onDismiss } = props;
  const styles =
    tone === 'success'
      ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
      : tone === 'warning'
        ? 'bg-amber-500/12 border-amber-500/25 text-amber-300'
        : tone === 'danger'
          ? 'bg-rose-500/12 border-rose-500/25 text-rose-300'
          : 'bg-sky-500/12 border-sky-500/25 text-sky-300';

  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning' || tone === 'danger'
        ? AlertCircle
        : Info;

  return (
    <div
      role="status"
      className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${styles}`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="font-medium leading-relaxed">{message}</span>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="بستن پیام"
          className="p-1 rounded-md hover:bg-white/10 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export function SlideOverDrawer(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly widthClass?: string;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}) {
  const {
    open,
    onClose,
    title,
    subtitle,
    widthClass = 'max-w-xl',
    children,
    footer,
  } = props;

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
          />
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className={`relative z-10 w-full ${widthClass} bg-[#171A20] text-[#F5F6F8] h-full shadow-2xl border-r border-white/[0.09] flex flex-col`}
          >
            <div className="px-6 py-4 border-b border-white/[0.09] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#F5F6F8] truncate">{title}</h2>
                {subtitle ? (
                  <p className="text-xs text-[#A2A7B2] mt-0.5 truncate">{subtitle}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن پنل"
                className="p-1.5 rounded-lg text-[#737A87] hover:text-[#F5F6F8] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">{children}</div>
            {footer ? (
              <div className="px-6 py-4 border-t border-white/[0.09] bg-[#101216] flex items-center justify-end gap-2">
                {footer}
              </div>
            ) : null}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

export function ModalDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly subtitle?: string;
  readonly maxWidthClass?: string;
  readonly children: ReactNode;
}) {
  const { open, onClose, title, subtitle, maxWidthClass = 'max-w-lg', children } = props;

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/65 backdrop-blur-[2px]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={`relative z-10 w-full ${maxWidthClass} bg-[#171A20] text-[#F5F6F8] rounded-2xl shadow-2xl border border-white/[0.09] overflow-hidden max-h-[90vh] flex flex-col`}
          >
            <div className="px-6 py-4 border-b border-white/[0.09] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#F5F6F8]">{title}</h2>
                {subtitle ? (
                  <p className="text-xs text-[#A2A7B2] mt-0.5">{subtitle}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن پنجره"
                className="p-1.5 rounded-lg text-[#737A87] hover:text-[#F5F6F8] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">{children}</div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

export function CleanEmptyState(props: {
  readonly title: string;
  readonly description: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}) {
  const { title, description, actionLabel, onAction } = props;
  return (
    <div className="bg-[#171A20] border border-white/[0.09] rounded-xl p-10 text-center max-w-2xl mx-auto my-4 space-y-3">
      <div className="w-10 h-10 rounded-xl bg-[#1D2128] text-[#A2A7B2] flex items-center justify-center mx-auto">
        <Inbox className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-semibold text-[#F5F6F8]">{title}</h3>
      <p className="text-xs text-[#A2A7B2] leading-relaxed max-w-md mx-auto">
        {description}
      </p>
      {actionLabel && onAction ? (
        <div className="pt-2">
          <button
            type="button"
            onClick={onAction}
            className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors cursor-pointer"
          >
            {actionLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
