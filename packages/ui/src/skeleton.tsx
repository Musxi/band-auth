import * as React from "react";
import { cn } from "./utils.ts";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-[var(--surface-header)]", className)}
      {...props}
    />
  );
}

export { Skeleton };
