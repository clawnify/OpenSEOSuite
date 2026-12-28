import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "./command";

export interface Option {
  value: string;
  label: string;
  hint?: string;
  /** Drawn before the label, in the list and on the button (a flag). */
  icon?: ReactNode;
  /** Segmented only: shown greyed and not choosable, with `hint` saying why. */
  disabled?: boolean;
}

/**
 * A select: a Popover holding a Command list, with a search box past ten
 * options. "view" changes what the page shows (the raised secondary shape in a
 * toolbar); "field" sets a value in a form (the input shape). The chosen option
 * is a highlight, never a tick.
 */
export function Select({
  options, value, onChange, kind = "view", label, prefix, className, disabled, placeholder = "Choose…",
}: {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  kind?: "view" | "field";
  /** The accessible name. */
  label: string;
  /** Shown before the value on a view select ("Rows: 100"). */
  prefix?: ReactNode;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          disabled={disabled}
          className={cn(
            "inline-flex min-w-0 items-center justify-between gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
            kind === "view"
              ? "h-7 rounded-sm bg-card pl-2.5 pr-1.5 text-sm shadow-raised hover:bg-secondary data-[state=open]:bg-secondary"
              : "h-10 w-full rounded-sm bg-secondary px-3 text-[0.9375rem] focus-visible:bg-card",
            className,
          )}
        >
          <span className={cn("inline-flex min-w-0 items-center gap-2", !current && "text-faint")}>
            {current?.icon}
            <span className="truncate">
              {prefix && <span className="text-muted-foreground">{prefix} </span>}
              {current?.label ?? placeholder}
            </span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[max(var(--radix-popover-trigger-width),14rem)]">
        <Command>
          {options.length > 10 && <CommandInput placeholder="Search…" />}
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            {options.map((o) => (
              <CommandItem
                key={o.value}
                value={`${o.label} ${o.value}`}
                aria-selected={o.value === value}
                onSelect={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
                className={cn(o.value === value && "bg-secondary font-medium")}
              >
                {o.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.hint && <span className="block truncate text-[0.75rem] font-normal text-muted-foreground">{o.hint}</span>}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** A few short choices side by side; the chosen one is the raised segment. A disabled one is greyed, its hint saying why. */
export function Segmented({ options, value, onChange, label, className }: { options: Option[]; value: string; onChange: (v: string) => void; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex h-7 w-fit max-w-full items-center gap-0.5 overflow-x-auto rounded-sm bg-secondary p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-disabled={o.disabled || undefined}
          title={o.disabled ? o.hint : undefined}
          onClick={() => !o.disabled && onChange(o.value)}
          className={cn(
            "h-6 shrink-0 rounded-[0.375rem] px-2.5 text-[0.8125rem] font-medium text-muted-foreground transition-colors",
            o.value === value && "bg-card text-foreground shadow-raised",
            o.disabled && "cursor-not-allowed text-faint",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
