import { useState } from "react";

/**
 * Six boxes on top of one real input: typing, pasting and SMS autofill ("one-time-code") all go into a single
 * field, so no digit is lost when focus would otherwise jump between boxes.
 */
export function CodeInput({
  value,
  onChange,
  length = 6,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  length?: number;
  disabled?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const active = Math.min(value.length, length - 1);

  return (
    <div className="relative w-fit">
      <input
        value={value}
        disabled={disabled}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={length}
        aria-label={`${length}-digit code`}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, length))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
      />
      <div className="flex gap-2" aria-hidden>
        {Array.from({ length }, (_, i) => (
          <div
            key={i}
            className={`num grid h-12 w-11 place-items-center rounded-lg border bg-panel text-[20px] font-medium transition ${
              focused && i === active ? "border-ink ring-4 ring-ink/5" : "border-line-2"
            }`}
          >
            {value[i] ??
              (focused && i === active ? (
                <span className="h-5 w-px animate-pulse bg-ink motion-reduce:animate-none" />
              ) : (
                ""
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}
