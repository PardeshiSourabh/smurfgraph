"use client";

import { DropdownMenu, Switch as RadixSwitch, ToggleGroup } from "radix-ui";
import type { ComponentProps } from "react";

const FRAME = "border-line inline-flex h-7 items-center rounded border";

export function Button({ className = "", ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={`${FRAME} hover:bg-raised justify-center gap-1.5 px-2.5 whitespace-nowrap transition-colors disabled:opacity-50 ${className}`}
      {...props}
    />
  );
}

export function Switch({ label, ...props }: ComponentProps<typeof RadixSwitch.Root> & { label: string }) {
  return (
    <label className="inline-flex h-7 items-center gap-2 whitespace-nowrap">
      <RadixSwitch.Root
        className="bg-line data-[state=checked]:bg-learned h-4 w-7 shrink-0 rounded-full p-0.5 transition-colors disabled:opacity-50"
        {...props}
      >
        <RadixSwitch.Thumb className="block size-3 rounded-full bg-white transition-transform data-[state=checked]:translate-x-3" />
      </RadixSwitch.Root>
      {label}
    </label>
  );
}

/** Exactly one option is always selected. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(next) => next !== "" && onChange(next as T)}
      className={`${FRAME} overflow-hidden`}
    >
      {(Object.keys(options) as T[]).map((key) => (
        <ToggleGroup.Item
          key={key}
          value={key}
          className="text-muted hover:text-ink data-[state=on]:bg-raised data-[state=on]:text-ink h-full px-2.5 whitespace-nowrap transition-colors focus-visible:-outline-offset-2"
        >
          {options[key]}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

export function Menu<T extends string>({
  label,
  options,
  onSelect,
  disabled,
}: {
  label: string;
  options: Record<T, string>;
  onSelect: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button disabled={disabled}>{label}</Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="bg-surface border-line z-10 min-w-36 rounded-md border p-1 shadow-lg">
          {(Object.keys(options) as T[]).map((key) => (
            <DropdownMenu.Item
              key={key}
              onSelect={() => onSelect(key)}
              className="data-[highlighted]:bg-raised rounded px-2 py-1 outline-none"
            >
              {options[key]}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
