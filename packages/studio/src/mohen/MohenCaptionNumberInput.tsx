import { useLayoutEffect, useRef } from "react";

type Props = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (value: number) => void;
};

/**
 * Let the native number field preserve partial input until the user finishes.
 * Normalizing each keystroke turns e.g. 5 into 12 while entering 58.
 */
export function MohenCaptionNumberInput({ label, value, min, max, step = 1, onCommit }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input && input.ownerDocument.activeElement !== input) {
      input.value = String(value);
    }
  }, [value]);

  return (
    <input
      ref={inputRef}
      aria-label={label}
      type="number"
      min={min}
      max={max}
      step={step}
      defaultValue={value}
      onBlur={(event) => {
        const input = event.currentTarget;
        const entered = input.valueAsNumber;
        const next = Number.isFinite(entered) ? Math.max(min, Math.min(max, entered)) : value;
        input.value = String(next);
        if (next !== value) onCommit(next);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.value = String(value);
          event.currentTarget.blur();
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
        }
      }}
    />
  );
}
