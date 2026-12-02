// 分段控件：一组互斥选项，横向紧凑排列。
// 相比"每格都塞长说明"的按钮组，短标签放格内、说明放控件下方一行，
// 手机上不会挤成多行。
export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** 选中该项时显示在控件下方的一行说明 */
  hint?: string;
}

export default function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  hint,
  className = '',
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (v: T) => void;
  /** 额外说明（显示在控件下方） */
  hint?: string;
  className?: string;
}) {
  const current = options.find((o) => o.value === value);
  return (
    <div className={className}>
      <div
        role="radiogroup"
        className="inline-flex max-w-full gap-1 rounded-lg bg-page p-1"
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              role="radio"
              aria-checked={active}
              onClick={() => onChange(opt.value)}
              className={`flex-none whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] transition-colors ${
                active
                  ? 'bg-accent font-medium text-white shadow-sm'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      {(current?.hint || hint) && (
        <p className="mt-1.5 text-[11px] leading-snug text-muted">
          {current?.hint || hint}
        </p>
      )}
    </div>
  );
}
