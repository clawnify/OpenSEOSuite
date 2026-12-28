import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

/** A tick box: a 16px square, ink when on, a dash when only some are on. */
export function Checkbox({
  checked, onChange, label, className,
}: {
  checked: boolean | "mixed";
  onChange: (on: boolean) => void;
  label: string;
  className?: string;
}) {
  const on = checked === true || checked === "mixed";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(checked !== true);
      }}
      className={cn("group inline-flex size-7 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      <span
        aria-hidden
        className={cn(
          "inline-flex size-4 items-center justify-center rounded-[0.25rem] transition-colors",
          on ? "bg-primary text-primary-foreground" : "border border-border bg-card group-hover:border-muted-foreground",
        )}
      >
        {checked === true && <Check className="size-3" strokeWidth={3} />}
        {checked === "mixed" && <Minus className="size-3" strokeWidth={3} />}
      </span>
    </button>
  );
}
