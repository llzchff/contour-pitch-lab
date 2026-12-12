import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

type Variant = 'primary' | 'ghost' | 'subtle' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-contour text-obsidian font-semibold hover:bg-[#5cc9fa] active:bg-[#2aa9e0] disabled:bg-line-strong disabled:text-ink-3',
  ghost: 'text-ink-2 hover:text-ink hover:bg-raised border border-line hover:border-line-strong disabled:text-ink-3/60 disabled:hover:bg-transparent',
  subtle: 'text-ink-2 hover:text-ink hover:bg-raised disabled:text-ink-3/50 disabled:hover:bg-transparent',
  danger: 'text-alert border border-alert/30 hover:bg-alert/10 hover:border-alert/60',
};

export function Button({
  variant = 'ghost',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  const sizing = size === 'sm' ? 'h-7 px-2.5 text-xs gap-1.5' : 'h-8 px-3 text-[13px] gap-2';
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed ${sizing} ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconButton({
  label,
  active = false,
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid h-8 w-8 place-items-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
        active ? 'bg-raised text-ink' : 'text-ink-2 hover:bg-raised hover:text-ink'
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="eyebrow">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** Label + live readout + range slider. */
export function SliderField({
  label,
  hint,
  value,
  min,
  max,
  step,
  readout,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  readout: ReactNode;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  const id = useId();
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[12.5px] text-ink-2" title={hint}>
          {label}
        </label>
        <span className="readout text-[12px] text-ink">{readout}</span>
      </div>
      <input
        id={id}
        type="range"
        className="slider"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ ['--fill' as string]: `${fill}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <p className="text-[11px] leading-snug text-ink-3">{hint}</p>}
    </div>
  );
}

/** Numeric input that commits on Enter or blur (so typing "1100" doesn't fire for "1", "11", …). */
export function NumberField({
  label,
  value,
  unit,
  min,
  max,
  step = 1,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Math.min(max, Math.max(min, Number(draft)));
    setDraft(null);
    if (Number.isFinite(v) && v !== value) onChange(v);
  };
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1 block text-[11px] text-ink-3">{label}</span>
      <span className="flex h-8 items-center rounded-md border border-line bg-obsidian px-2 focus-within:border-contour/70">
        <input
          id={id}
          type="number"
          className="num-input w-full min-w-0 bg-transparent text-[12.5px] text-ink outline-none disabled:text-ink-3"
          value={draft ?? Math.round(value)}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(null);
          }}
          onBlur={commit}
        />
        <span className="readout ml-1 text-[11px] text-ink-3">{unit}</span>
      </span>
    </label>
  );
}

/**
 * Two-thumb range slider on a logarithmic axis (for frequency bands).
 * Two overlaid native range inputs keep keyboard and screen-reader support.
 */
export function LogRangeSlider({
  min,
  max,
  low,
  high,
  minRatio = 1.5,
  ticks = [],
  disabled,
  onChange,
  labels,
}: {
  min: number;
  max: number;
  low: number;
  high: number;
  /** Enforced minimum high/low ratio. */
  minRatio?: number;
  ticks?: number[];
  disabled?: boolean;
  onChange: (low: number, high: number) => void;
  labels: [string, string];
}) {
  const STEPS = 300; // one keyboard step ≈ 1.3% in frequency (always ≥ 1 Hz after rounding)
  const toPos = (hz: number) => Math.round((Math.log(hz / min) / Math.log(max / min)) * STEPS);
  const toHz = (pos: number) => min * Math.pow(max / min, pos / STEPS);
  const pLo = toPos(low);
  const pHi = toPos(high);
  const pct = (p: number) => `${(p / STEPS) * 100}%`;
  const round = (hz: number) => (hz < 200 ? Math.round(hz) : Math.round(hz / 5) * 5);
  return (
    <div className="relative pt-1">
      <div className="relative h-[18px]">
        <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-line-strong" />
        <div
          className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-contour"
          style={{ left: pct(pLo), width: `calc(${pct(pHi)} - ${pct(pLo)})` }}
        />
        <input
          type="range"
          aria-label={labels[0]}
          className="slider dual absolute inset-0"
          min={0}
          max={STEPS}
          value={pLo}
          disabled={disabled}
          onChange={(e) => {
            const hz = round(toHz(Number(e.target.value)));
            onChange(Math.min(hz, Math.floor(high / minRatio)), high);
          }}
        />
        <input
          type="range"
          aria-label={labels[1]}
          className="slider dual absolute inset-0"
          min={0}
          max={STEPS}
          value={pHi}
          disabled={disabled}
          onChange={(e) => {
            const hz = round(toHz(Number(e.target.value)));
            onChange(low, Math.max(hz, Math.ceil(low * minRatio)));
          }}
        />
      </div>
      <div className="relative mt-0.5 h-3">
        {ticks.map((t) => (
          <span key={t} className="readout absolute -translate-x-1/2 text-[9.5px] text-ink-3" style={{ left: pct(toPos(t)) }}>
            {t >= 1000 ? `${t / 1000}k` : t}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Segmented<T extends number | string | boolean>({
  options,
  value,
  disabled,
  onChange,
  ariaLabel,
}: {
  options: { value: T; label: string; disabled?: boolean; title?: string | undefined }[];
  value: T;
  disabled?: boolean;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="grid auto-cols-fr grid-flow-col rounded-md border border-line bg-obsidian p-0.5">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled || o.disabled}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={`readout h-7 rounded-[5px] text-[12px] transition-colors disabled:cursor-not-allowed ${
              active ? 'bg-raised text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)]' : 'text-ink-3 hover:text-ink-2'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function KeyValue({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12.5px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-3">{k}</dt>
          <dd className="readout min-w-0 truncate text-right text-ink-2">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="readout rounded border border-line-strong bg-raised px-1.5 py-px text-[10.5px] text-ink-2">{children}</kbd>
  );
}

/** Accessible on/off switch with a label and an optional hint line. */
export function Switch({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className={`flex items-start justify-between gap-4 ${disabled ? 'opacity-50' : ''}`}>
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <div className="text-[12.5px] text-ink">{label}</div>
        {hint && <div className="mt-0.5 text-[11.5px] leading-snug text-ink-3">{hint}</div>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full border transition-colors ${
          checked ? 'border-contour/70 bg-contour/80' : 'border-line-strong bg-obsidian'
        }`}
      >
        <span
          className={`absolute left-0 top-[2px] h-3 w-3 rounded-full transition-transform ${checked ? 'translate-x-[15px] bg-obsidian' : 'translate-x-[2px] bg-ink-3'}`}
        />
      </button>
    </div>
  );
}
