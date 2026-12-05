import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums",
  {
    variants: {
      variant: {
        default: "border-primary-border bg-primary-soft text-primary-soft-foreground",
        outline: "border-border bg-card text-secondary-ink",
        muted: "border-border bg-secondary text-secondary-ink",
        success: "border-success-border bg-success-soft text-success-foreground",
      },
    },
    defaultVariants: {
      variant: "outline",
    },
  },
);

function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
