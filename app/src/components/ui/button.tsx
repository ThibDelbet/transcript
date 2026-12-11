import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors " +
    "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-300/60 disabled:pointer-events-none disabled:opacity-40",
  {
    variants: {
      variant: {
        default: "bg-white text-ink-950 hover:bg-white/90",
        primary: "bg-gradient-to-b from-cyan-300 to-sky-400 font-semibold text-ink-950 shadow-sm shadow-cyan-500/20 hover:from-cyan-200 hover:to-sky-300",
        secondary: "bg-cyan-300/[0.12] text-cyan-50 hover:bg-cyan-300/20",
        ghost: "text-slate-300 hover:bg-white/[0.07] hover:text-white",
        outline: "border border-white/15 bg-white/[0.04] text-white hover:bg-white/[0.08]",
        danger: "bg-rose-500/80 text-white hover:bg-rose-500",
        success: "bg-emerald-500/80 text-white hover:bg-emerald-500"
      },
      size: {
        sm: "h-7 px-2.5 text-xs",
        md: "h-8 px-3 text-sm",
        lg: "h-10 px-4 text-sm",
        icon: "h-8 w-8",
        "icon-sm": "h-7 w-7"
      }
    },
    defaultVariants: { variant: "secondary", size: "md" }
  }
)

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = "button", ...props }, ref) => (
  <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
))
Button.displayName = "Button"
