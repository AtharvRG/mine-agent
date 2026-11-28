"use client";

import React, {
  useRef,
  useEffect,
  useState,
  createContext,
  useContext,
  useCallback,
} from "react";
import { ArrowDownIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface ConversationContextValue {
  scrollToBottom: () => void;
  isAtBottom: boolean;
}

const ConversationContext = createContext<ConversationContextValue>({
  scrollToBottom: () => {},
  isAtBottom: true,
});

export function Conversation({
  children,
  className = "",
}: React.HTMLAttributes<HTMLDivElement>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);

  const scrollToBottom = useCallback(() => {
    if (containerRef.current) {
      containerRef.current.scrollTo({
        top: containerRef.current.scrollHeight,
        behavior: "smooth",
      });
    }
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleScroll = () => {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
      setIsAtBottom(atBottom);
    };
    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <ConversationContext.Provider value={{ scrollToBottom, isAtBottom }}>
      <div
        ref={containerRef}
        className={cn("relative flex-1 overflow-y-auto scroll-smooth", className)}
      >
        {children}
      </div>
    </ConversationContext.Provider>
  );
}

export function ConversationContent({
  children,
  className = "",
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("w-full max-w-[720px] mx-auto px-4 pt-8 pb-12 space-y-10", className)}>
      {children}
    </div>
  );
}

export function ConversationScrollButton() {
  const { scrollToBottom, isAtBottom } = useContext(ConversationContext);
  if (isAtBottom) return null;

  return (
    <button
      type="button"
      onClick={scrollToBottom}
      aria-label="Scroll to bottom"
      className="fixed bottom-32 right-8 z-20 inline-flex size-9 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-popover)] text-[var(--fg-primary)] shadow-xl hover:scale-105 transition-transform cursor-pointer"
    >
      <ArrowDownIcon className="size-4" />
    </button>
  );
}