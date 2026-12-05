import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      className={cn(
        "flex h-13 w-full rounded-md border border-input bg-input-surface px-4 text-base text-foreground transition-colors duration-150 placeholder:text-muted-foreground hover:border-secondary-ink focus-visible:border-foreground focus-visible:bg-card focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 sm:text-[15px]",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
