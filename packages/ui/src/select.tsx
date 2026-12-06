import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "./utils.ts";

export interface SelectProps
  extends Omit<React.ComponentProps<"select">, "size"> {
  size?: "default" | "sm";
  wrapperClassName?: string;
  onValueChange?: (value: string) => void;
}

const HAS_WIDTH_CLASS_RE = /(?:^|\s)(?:[a-z0-9-]+:)?w-/;

function Select({
  className,
  wrapperClassName,
  size = "default",
  onChange,
  onValueChange,
  children,
  ...props
}: SelectProps) {
  const hasExplicitWidth = HAS_WIDTH_CLASS_RE.test(className ?? "");

  const handleChange = React.useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      onChange?.(event);
      onValueChange?.(event.target.value);
    },
    [onChange, onValueChange],
  );

  return (
    <span
      data-slot="select-wrapper"
      className={cn(
        "relative inline-grid grid-cols-1 items-center",
        !hasExplicitWidth && "w-full",
        wrapperClassName,
      )}
    >
      <select
        data-slot="select"
        onChange={handleChange}
        className={cn(
          "col-start-1 row-start-1 w-full min-w-0 appearance-none rounded-md border border-[var(--border-input)] bg-card pl-3 pr-9 text-base text-foreground transition-[color,border-color,box-shadow] duration-[160ms] ease-[var(--motion-ease)] outline-none cursor-pointer md:text-sm",
          size === "sm" ? "h-8 text-xs md:text-xs" : "h-11 md:h-10",
          "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
          "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
          "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none col-start-1 row-start-1 mr-2.5 size-4 justify-self-end text-muted-foreground"
      />
    </span>
  );
}

function SelectOption({
  ...props
}: React.ComponentProps<"option">) {
  return <option data-slot="select-option" {...props} />;
}

function SelectGroup({
  ...props
}: React.ComponentProps<"optgroup">) {
  return <optgroup data-slot="select-group" {...props} />;
}

export { Select, SelectOption, SelectGroup };
