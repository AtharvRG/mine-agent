"use client";

import React, { createContext, useContext, useState } from "react";
import { cn } from "@/lib/utils";

interface CollapsibleContextValue {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const CollapsibleContext = createContext<CollapsibleContextValue>({
  open: false,
  onOpenChange: () => {},
});

export interface CollapsibleProps extends React.ComponentProps<"div"> {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  asChild?: boolean;
}

export function Collapsible({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  asChild = false,
  children,
  className,
  ...props
}: CollapsibleProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

  const handleOpenChange = (next: boolean) => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };

  const state = isOpen ? "open" : "closed";

  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<Record<string, unknown>>;
    return (
      <CollapsibleContext.Provider
        value={{ open: isOpen, onOpenChange: handleOpenChange }}
      >
        {React.cloneElement(child, {
          "data-state": state,
          className: cn("group", className, child.props.className as string),
        })}
      </CollapsibleContext.Provider>
    );
  }

  return (
    <CollapsibleContext.Provider
      value={{ open: isOpen, onOpenChange: handleOpenChange }}
    >
      <div data-state={state} className={cn("group", className)} {...props}>
        {children}
      </div>
    </CollapsibleContext.Provider>
  );
}

export function CollapsibleTrigger({
  children,
  className,
  onClick,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> & { asChild?: boolean }) {
  const { open, onOpenChange } = useContext(CollapsibleContext);
  const state = open ? "open" : "closed";

  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<Record<string, unknown>>;
    const existingClick = child.props.onClick as
      | React.MouseEventHandler
      | undefined;
    return React.cloneElement(child, {
      "data-state": state,
      onClick: (e: React.MouseEvent) => {
        onOpenChange(!open);
        existingClick?.(e);
        onClick?.(e as React.MouseEvent<HTMLButtonElement>);
      },
    });
  }

  return (
    <button
      type="button"
      data-state={state}
      onClick={(e) => {
        onOpenChange(!open);
        onClick?.(e);
      }}
      className={className}
      {...props}
    >
      {children}
    </button>
  );
}

export function CollapsibleContent({
  children,
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const { open } = useContext(CollapsibleContext);
  const state = open ? "open" : "closed";

  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<Record<string, unknown>>;
    return (
      <div data-state={state} className="studio-collapse" aria-hidden={!open}>
        <div className="studio-collapse-inner">
          {React.cloneElement(child, {
            "data-state": state,
            className: cn(className, child.props.className as string),
          })}
        </div>
      </div>
    );
  }

  return (
    <div data-state={state} className="studio-collapse" aria-hidden={!open}>
      <div className={cn("studio-collapse-inner", className)} {...props}>
        {children}
      </div>
    </div>
  );
}