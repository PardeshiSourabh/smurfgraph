import type { ComponentProps, ReactNode } from "react";

export function Panel({
  title,
  aside,
  className = "",
  children,
  ...rest
}: ComponentProps<"section"> & { title: string; aside?: ReactNode }) {
  return (
    <section
      aria-label={title}
      className={`bg-surface border-line flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border ${className}`}
      {...rest}
    >
      <header className="border-line flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-3 border-b px-3 py-1">
        <h2 className="font-medium">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}
