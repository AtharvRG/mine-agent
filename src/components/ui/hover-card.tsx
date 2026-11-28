"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

interface HoverCardContextValue {
  open: boolean;
  handleEnter: () => void;
  handleLeave: () => void;
  triggerRect: DOMRect | null;
  triggerRef: React.RefObject<HTMLSpanElement | null>;
}

const HoverCardContext = createContext<HoverCardContextValue>({
  open: false,
  handleEnter: () => {},
  handleLeave: () => {},
  triggerRect: null,
  triggerRef: React.createRef<HTMLSpanElement>(),
});

export function HoverCard({
  children,
  openDelay = 40,
  closeDelay = 160,
}: {
  children: React.ReactNode;
  openDelay?: number;
  closeDelay?: number;
}) {
  const [open, setOpen] = useState(false);
  const [triggerRect, setTriggerRect] = useState<DOMRect | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleEnter = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = setTimeout(() => {
      if (triggerRef.current) {
        setTriggerRect(triggerRef.current.getBoundingClientRect());
      }
      setOpen(true);
    }, openDelay);
  };

  const handleLeave = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), closeDelay);
  };

  useEffect(() => {
    if (!open) return;
    const sync = () => {
      if (triggerRef.current) {
        setTriggerRect(triggerRef.current.getBoundingClientRect());
      }
    };
    window.addEventListener("scroll", sync, true);
    window.addEventListener("resize", sync);
    return () => {
      window.removeEventListener("scroll", sync, true);
      window.removeEventListener("resize", sync);
    };
  }, [open]);

  return (
    <HoverCardContext.Provider
      value={{ open, handleEnter, handleLeave, triggerRect, triggerRef }}
    >
      <span
        ref={triggerRef}
        className="relative inline-flex items-center"
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
      >
        {children}
      </span>
    </HoverCardContext.Provider>
  );
}

export function HoverCardTrigger({
  children,
}: {
  asChild?: boolean;
  children: React.ReactNode;
}) {
  return <>{children}</>;
}

export function HoverCardContent({
  children,
  className,
  side = "bottom",
  align = "center",
  width = 280,
}: {
  children: React.ReactNode;
  className?: string;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  width?: number;
}) {
  const { open, handleEnter, handleLeave, triggerRect } =
    useContext(HoverCardContext);

  if (!open || !triggerRect || typeof document === "undefined") return null;

  const MARGIN = 12;
  const GAP = 10;

  let left = triggerRect.left + triggerRect.width / 2 - width / 2;
  if (align === "start") left = triggerRect.left;
  if (align === "end") left = triggerRect.right - width;

  left = Math.max(MARGIN, Math.min(left, window.innerWidth - width - MARGIN));

  const placeTop =
    side === "top" ||
    (side === "bottom" && window.innerHeight - triggerRect.bottom < 180);

  const style: React.CSSProperties = placeTop
    ? {
        position: "fixed",
        left: `${left}px`,
        bottom: `${window.innerHeight - triggerRect.top + GAP}px`,
        width: `${width}px`,
      }
    : {
        position: "fixed",
        left: `${left}px`,
        top: `${triggerRect.bottom + GAP}px`,
        width: `${width}px`,
      };

  return createPortal(
    <div
      style={style}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className={cn(
        "z-[9999] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-popover)] p-3 text-[var(--fg-primary)] shadow-2xl animate-studio-popover studio-surface",
        className
      )}
    >
      {children}
    </div>,
    document.body
  );
}