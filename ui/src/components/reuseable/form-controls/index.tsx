"use client";

import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes } from "react";

const field = "rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
    function Select({ className = "", children, ...props }, ref) {
        return <select ref={ref} className={`${field} max-w-full cursor-pointer ${className}`} {...props}>{children}</select>;
    },
);

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
    function Input({ className = "", type = "text", ...props }, ref) {
        return <input ref={ref} type={type} className={`${type === "file" ? "cursor-pointer" : field} ${className}`} {...props} />;
    },
);
