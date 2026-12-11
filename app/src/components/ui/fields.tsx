import * as React from "react"
import { cn } from "@/lib/utils"

const fieldClass =
  "w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white placeholder:text-slate-400/70 " +
  "focus:border-cyan-300/50 focus:outline-none disabled:opacity-50"

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldClass, "h-9", className)} {...props} />
))
Input.displayName = "Input"

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => <textarea ref={ref} className={cn(fieldClass, "min-h-[96px] resize-y leading-relaxed", className)} {...props} />
)
Textarea.displayName = "Textarea"

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(fieldClass, "h-9 cursor-pointer bg-ink-850", className)} {...props} />
))
Select.displayName = "Select"

interface ToggleProps {
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
  label?: string
  /** "sm" fits a toolbar row (the panel); the default fits a settings row. */
  size?: "sm"
}

export function Toggle({ checked, onChange, disabled, label, size }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 items-center rounded-full border transition-colors disabled:opacity-40",
        size === "sm" ? "h-4 w-7" : "h-6 w-11",
        checked ? "border-cyan-200/50 bg-cyan-400" : "border-white/15 bg-white/10"
      )}
    >
      <span
        className={cn(
          "inline-block rounded-full bg-white shadow transition-transform",
          size === "sm" ? (checked ? "h-2.5 w-2.5 translate-x-3.5" : "h-2.5 w-2.5 translate-x-0.5") : checked ? "h-4 w-4 translate-x-6" : "h-4 w-4 translate-x-1"
        )}
      />
    </button>
  )
}

interface FieldProps {
  label: string
  hint?: string
  children: React.ReactNode
  inline?: boolean
}

/** Label + description + control, stacked or side by side. */
export function Field({ label, hint, children, inline }: FieldProps) {
  return (
    <div className={cn("rounded-lg border border-white/10 bg-white/5 p-4", inline && "flex items-center justify-between gap-4")}>
      <div className={cn(!inline && "mb-3")}>
        <div className="text-sm font-medium text-white">{label}</div>
        {hint && <p className="mt-0.5 text-xs text-white/55">{hint}</p>}
      </div>
      <div className={cn(inline && "shrink-0")}>{children}</div>
    </div>
  )
}
