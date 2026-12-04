interface ToggleRowProps {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function ToggleRow({
  id,
  title,
  description,
  checked,
  disabled = false,
  onChange,
}: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-6 px-5 py-4">
      <div className="flex flex-col gap-0.5">
        <label
          htmlFor={id}
          className={`font-label text-label-lg ${disabled ? 'text-on-surface-variant' : 'text-on-surface'}`}
        >
          {title}
        </label>
        <span className="font-body text-body-sm text-on-surface-variant">{description}</span>
      </div>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 shrink-0 rounded-xs border-outline-variant bg-surface-container-lowest text-primary-container focus:ring-0 disabled:cursor-not-allowed disabled:opacity-50"
      />
    </div>
  );
}
