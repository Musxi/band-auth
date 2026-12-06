import * as React from "react";
import { Check, Minus } from "lucide-react";
import { cn } from "./utils.ts";

export interface CheckboxProps
  extends Omit<React.ComponentProps<"input">, "type"> {
  indeterminate?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

function assignRef<T>(
  ref: React.Ref<T> | undefined,
  value: T | null,
): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

function Checkbox({
  className,
  indeterminate = false,
  onChange,
  onCheckedChange,
  ref,
  ...props
}: CheckboxProps) {
  const innerRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (innerRef.current) {
      innerRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  const handleRef = React.useCallback(
    (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (node) {
        node.indeterminate = indeterminate;
      }
      assignRef(ref, node);
    },
    [indeterminate, ref],
  );

  const handleChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      onChange?.(event);
      onCheckedChange?.(event.target.checked);
    },
    [onChange, onCheckedChange],
  );

  return (
    <span
      data-slot="checkbox-wrapper"
      className="relative inline-flex size-4 shrink-0 items-center justify-center align-middle"
    >
      <input
        {...props}
        ref={handleRef}
        type="checkbox"
        data-slot="checkbox"
        data-state={
          indeterminate
            ? "indeterminate"
            : props.checked
              ? "checked"
              : "unchecked"
        }
        onChange={handleChange}
        className={cn(
          "peer size-4 shrink-0 appearance-none rounded border border-[var(--border-input)] bg-card transition-[color,background-color,border-color,box-shadow] duration-[160ms] ease-[var(--motion-ease)] outline-none cursor-pointer",
          "checked:border-primary checked:bg-primary indeterminate:border-primary indeterminate:bg-primary",
          "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      />
      {indeterminate ? (
        <Minus
          aria-hidden="true"
          strokeWidth={2.75}
          className="pointer-events-none absolute size-3 text-primary-foreground"
        />
      ) : (
        <Check
          aria-hidden="true"
          strokeWidth={2.75}
          className="pointer-events-none absolute size-3 text-primary-foreground opacity-0 transition-opacity duration-[160ms] peer-checked:opacity-100"
        />
      )}
    </span>
  );
}

export { Checkbox };
