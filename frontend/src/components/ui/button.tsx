"use client";
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[--ring] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-[#e3a943] text-black hover:bg-[#d09a37]",
        outline: "border border-[--border] bg-white hover:bg-[--muted] text-[--foreground]",
        ghost: "hover:bg-[--muted] text-[--foreground]",
        destructive: "bg-[--destructive] text-white hover:bg-red-600",
        // Variantes para as telas de fundo escuro.
        contorno: "border border-[#e3a943]/70 bg-transparent text-[#e3a943] hover:bg-[#e3a943]/10",
        fantasma: "text-[#c9c9cf] hover:bg-white/5 hover:text-white",
        perigo: "border border-[#f0414b]/80 bg-transparent text-[#f0414b] hover:bg-[#f0414b]/10",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8 px-3 text-xs",
        lg: "h-12 px-6 text-base",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
