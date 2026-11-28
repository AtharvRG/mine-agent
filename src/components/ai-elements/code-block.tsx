"use client";

import React, {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
} from "react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { bundledLanguages, bundledThemes, type BundledLanguage } from "shiki";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const isItalic = (fs: number | undefined) => Boolean(fs && (fs & 1));
const isBold = (fs: number | undefined) => Boolean(fs && (fs & 2));
const isUnderline = (fs: number | undefined) => Boolean(fs && (fs & 4));

interface TokenizedCode {
  tokens: ThemedToken[][];
}

const tokensCache = new Map<string, TokenizedCode>();
let corePromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();

async function getCoreHighlighter(): Promise<HighlighterCore> {
  if (!corePromise) {
    corePromise = createHighlighterCore({
      themes: [
        bundledThemes["github-light"](),
        bundledThemes["github-dark"](),
      ],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  }
  return corePromise;
}

const LANG_ALIASES: Record<string, BundledLanguage> = {
  py: "python",
  js: "javascript",
  ts: "typescript",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  ps1: "powershell",
  yml: "yaml",
  md: "markdown",
  golang: "go",
};

function resolveLang(raw: string): BundledLanguage | "text" {
  const clean = raw.toLowerCase().trim();
  const mapped = (LANG_ALIASES[clean] || clean) as BundledLanguage;
  if (mapped in bundledLanguages) return mapped;
  return "text";
}

async function highlightAsync(
  code: string,
  language: string
): Promise<TokenizedCode> {
  const lang = resolveLang(language);
  const cacheKey = `${lang}:${code.length}:${code.slice(0, 80)}:${code.slice(-80)}`;
  const hit = tokensCache.get(cacheKey);
  if (hit) return hit;

  const highlighter = await getCoreHighlighter();
  if (lang !== "text" && !loadedLangs.has(lang)) {
    try {
      await highlighter.loadLanguage(bundledLanguages[lang]());
      loadedLangs.add(lang);
    } catch {
      // fall through to text
    }
  }

  const effectiveLang = loadedLangs.has(lang) ? lang : "text";
  const result = highlighter.codeToTokens(code, {
    lang: effectiveLang,
    themes: { dark: "github-dark", light: "github-light" },
  });

  const tokenized = { tokens: result.tokens };
  tokensCache.set(cacheKey, tokenized);
  return tokenized;
}

const createRawTokens = (code: string): TokenizedCode => ({
  tokens: code.split("\n").map((line) =>
    line === "" ? [] : [{ color: "inherit", content: line } as ThemedToken]
  ),
});

const TokenSpan = ({ token }: { token: ThemedToken }) => (
  <span
    className="dark:!text-[var(--shiki-dark)]"
    style={
      {
        color: token.color,
        fontStyle: isItalic(token.fontStyle) ? "italic" : undefined,
        fontWeight: isBold(token.fontStyle) ? "bold" : undefined,
        textDecoration: isUnderline(token.fontStyle) ? "underline" : undefined,
        ...token.htmlStyle,
      } as CSSProperties
    }
  >
    {token.content}
  </span>
);

const CodeBlockBody = memo(
  ({
    tokenized,
    showLineNumbers,
  }: {
    tokenized: TokenizedCode;
    showLineNumbers: boolean;
  }) => (
    <pre className="m-0 p-4 text-[13px] leading-6 overflow-x-auto bg-transparent">
      <code
        className={cn(
          "font-tech text-[13px]",
          showLineNumbers && "[counter-increment:line_0] [counter-reset:line]"
        )}
      >
        {tokenized.tokens.map((line, lineIdx) => (
          <span
            key={lineIdx}
            className={
              showLineNumbers
                ? "block before:content-[counter(line)] before:inline-block before:[counter-increment:line] before:w-7 before:mr-4 before:text-right before:text-[var(--fg-muted)] before:select-none"
                : "block"
            }
          >
            {line.length === 0
              ? "\n"
              : line.map((token, tIdx) => (
                  <TokenSpan key={`${lineIdx}-${tIdx}`} token={token} />
                ))}
          </span>
        ))}
      </code>
    </pre>
  )
);
CodeBlockBody.displayName = "CodeBlockBody";

const CodeBlockContext = createContext<{ code: string }>({ code: "" });

export function CodeBlock({
  code,
  language = "text",
  filename,
  showLineNumbers = false,
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  code: string;
  language?: string;
  filename?: string;
  showLineNumbers?: boolean;
}) {
  const rawTokens = useMemo(() => createRawTokens(code), [code]);
  const requestKey = `${language}::${code}`;
  const [highlighted, setHighlighted] = useState<{
    key: string;
    data: TokenizedCode;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    highlightAsync(code, language)
      .then((res) => {
        if (!cancelled) setHighlighted({ key: requestKey, data: res });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [code, language, requestKey]);

  const activeTokens =
    highlighted?.key === requestKey ? highlighted.data : rawTokens;

  return (
    <CodeBlockContext.Provider value={{ code }}>
      <div
        className={cn(
          "group relative w-full overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--fg-primary)] my-4",
          className
        )}
        {...props}
      >
        {children ?? (
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-2 font-tech text-[11px] text-[var(--fg-muted)]">
            <span className="uppercase tracking-wider">
              {filename || language}
            </span>
            <CodeBlockCopyButton />
          </div>
        )}
        <CodeBlockBody
          tokenized={activeTokens}
          showLineNumbers={showLineNumbers}
        />
      </div>
    </CodeBlockContext.Provider>
  );
}

export function CodeBlockCopyButton({ className }: { className?: string }) {
  const { code } = useContext(CodeBlockContext);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number>(0);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }, [code]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return (
    <Button
      size="icon"
      variant="ghost"
      onClick={handleCopy}
      className={cn("size-6", className)}
      aria-label="Copy code"
    >
      {copied ? (
        <CheckIcon className="size-3.5 text-[var(--fg-primary)]" />
      ) : (
        <CopyIcon className="size-3.5" />
      )}
    </Button>
  );
}