"use client";

import { useState, useRef, useCallback } from "react";
import { useTheme } from "next-themes";
import Image from "next/image";
import {
  Send,
  Paperclip,
  MoreVertical,
  User,
  ImageIcon,
  FileUp,
  X,
  Trash2,
  LogOut,
  Sun,
  Moon,
  Globe,
} from "lucide-react";
import { cn } from "@/lib/utils";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";

interface Message {
  id: string;
  role: "assistant" | "user";
  content: string;
  timestamp: string;
  attachments?: { name: string; type: string; data?: string }[];
}

export interface QuoteItem {
  name: string;
  qty: string;
  unit: string;
  price: string;
}

export interface QuoteData {
  id: string;
  client: string;
  project: string;
  items: QuoteItem[];
  subtotal: string;
  tax: string;
  total: string;
  validUntil: string;
  status: string;
}

interface ChatPanelProps {
  onQuoteUpdate: (updater: (prev: QuoteData) => QuoteData) => void;
  lang: "pl" | "en";
  setLang: (lang: "pl" | "en") => void;
}

export function ChatPanel({ onQuoteUpdate, lang, setLang }: ChatPanelProps) {
  const { theme, setTheme } = useTheme();
  const t = translations[lang];

  const initialMessages: Message[] = [
    {
      id: "1",
      role: "assistant",
      content: t.welcome,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    },
  ];

  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<
    { name: string; type: string; data?: string }[]
  >([]);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  const clearChat = () => {
    setMessages(initialMessages);
    setShowOptionsMenu(false);
    window.location.reload(); // Najbezpieczniejszy reset
  };

  const parseQuoteFromContent = (content: string) => {
    const rows = content.split("\n");
    const items: QuoteItem[] = [];

    rows.forEach((row) => {
      // Wykrywanie tabeli (pipes) lub list z cenami
      if (
        (row.includes("|") &&
          !row.includes("---") &&
          !row.toLowerCase().includes("produkt")) ||
        /\d+,\d{2}\s*zł/i.test(row)
      ) {
        const cols = row.includes("|")
          ? row
              .split("|")
              .map((c) => c.trim())
              .filter(Boolean)
          : row
              .split(/\t|\s{2,}/)
              .map((p) => p.trim())
              .filter(Boolean);

        if (cols.length >= 3) {
          const name = cols[0];
          const qty = cols.find((c) => /\d+\s*(szt|op|m2|l)/i.test(c)) || "1";
          const pricePart = cols[cols.length - 1];
          const cleanPrice = pricePart
            .replace(/[^0-9,.]/g, "")
            .replace(",", ".");

          if (name && !isNaN(parseFloat(cleanPrice))) {
            items.push({ name, qty, unit: "", price: cleanPrice });
          }
        }
      }
    });

    if (items.length === 0) return null;

    const subtotal = items.reduce(
      (sum, item) => sum + (parseFloat(item.price) || 0),
      0,
    );
    const tax = subtotal * 0.23;
    const total = subtotal + tax;

    return {
      items,
      subtotal: subtotal.toLocaleString("pl-PL", { minimumFractionDigits: 2 }),
      tax: tax.toLocaleString("pl-PL", { minimumFractionDigits: 2 }),
      total: total.toLocaleString("pl-PL", { minimumFractionDigits: 2 }),
    };
  };

  const handleSend = async () => {
    if (!input.trim() && attachments.length === 0) return;

    const currentAttachments = [...attachments];
    const userMsg: Message = {
      id: Date.now().toString(),
      role: "user",
      content: input,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
      attachments:
        currentAttachments.length > 0 ? currentAttachments : undefined,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setAttachments([]);
    setIsTyping(true);
    setTimeout(scrollToBottom, 50);

    try {
      const formData = new FormData();
      const fullMessage =
        input +
        (currentAttachments.length
          ? ` [Załącznik: ${currentAttachments[0].name}]`
          : "");
      formData.append("message", fullMessage);
      formData.append("lang", lang);

      // Wybieramy pierwszy obraz jako 'file' dla endpointu Vision
      if (currentAttachments.length > 0) {
        const att = currentAttachments[0];
        if (att.data) {
          const res = await fetch(att.data);
          const blob = await res.blob();
          formData.append("file", blob, att.name);
        }
      }

      const response = await fetch("/api/chat", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Błąd");

      const aiContent = data.output || data.message || "Błąd asystenta.";
      const aiMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: aiContent,
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      };

      setMessages((prev) => [...prev, aiMsg]);

      const parsed = parseQuoteFromContent(aiContent);
      if (parsed) onQuoteUpdate((prev: QuoteData) => ({ ...prev, ...parsed }));
    } catch (error: unknown) {
      toast.error((error as Error).message || "Wystąpił nieznany błąd");
    } finally {
      setIsTyping(false);
      setTimeout(scrollToBottom, 50);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files) {
      const processed = await Promise.all(
        Array.from(files).map(async (file) => {
          // Precyzyjne otypowanie obietnicy (Promise)
          return new Promise<{ name: string; type: string; data?: string }>(
            (resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                resolve({
                  name: file.name,
                  type: file.type.startsWith("image/") ? "image" : "document",
                  // Zrzutowanie wyniku na stringa (Base64), aby pasowało do interfejsu
                  data: reader.result ? (reader.result as string) : undefined,
                });
              };
              reader.readAsDataURL(file);
            },
          );
        }),
      );
      setAttachments((prev) => [...prev, ...processed]);
      // Reset input value to allow selecting the same file again
      e.target.value = "";
    }
    setShowAttachMenu(false);
  };

  return (
    <div className="flex flex-col h-full bg-background no-print">
      <header className="flex items-center justify-between px-6 h-16 border-b border-border bg-background shadow-sm z-10">
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="w-10 h-10 rounded-full bg-white dark:bg-slate-200 flex items-center justify-center shadow-md overflow-hidden border border-border">
              <Image src="/panel_logo.png" alt="Logo" width={38} height={38} />
            </div>
            <div className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-background" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-secondary leading-tight">
              {t.assistantName}
            </h2>
            <p className="text-[10px] font-bold text-primary uppercase">
              AB Bechcicki &middot; Online
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setLang(lang === "pl" ? "en" : "pl")}
            className="w-10 h-8 rounded-lg flex items-center justify-center text-secondary border border-border bg-card shadow-sm"
          >
            <Globe className="w-4 h-4 mr-1" />
            <span className="text-[10px] font-bold uppercase">{lang}</span>
          </button>
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-secondary border border-border bg-card shadow-sm"
          >
            {theme === "dark" ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
          <div className="relative">
            <button
              onClick={() => setShowOptionsMenu(!showOptionsMenu)}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-secondary border border-border bg-card shadow-sm"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {showOptionsMenu && (
              <div className="absolute right-0 top-10 w-48 bg-popover border border-border rounded-xl shadow-xl z-50 p-1.5 animate-in fade-in zoom-in duration-200">
                <button
                  onClick={clearChat}
                  className="flex items-center gap-3 w-full px-3 py-2 rounded-lg text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="w-4 h-4" />
                  {t.clearChat}
                </button>
                <button
                  onClick={() => window.location.reload()}
                  className="flex items-center gap-3 w-full px-3 py-2 rounded-lg text-secondary hover:bg-muted"
                >
                  <LogOut className="w-4 h-4" />
                  {t.endChat}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 bg-slate-50/30 dark:bg-background/40 custom-scrollbar">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={cn(
              "flex gap-3 max-w-[95%] md:max-w-[85%]",
              msg.role === "user" ? "ml-auto flex-row-reverse" : "",
            )}
          >
            <div
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 shadow-sm overflow-hidden border border-border",
                msg.role === "assistant" ? "bg-white p-1" : "bg-primary",
              )}
            >
              {msg.role === "assistant" ? (
                <Image src="/logo.png" alt="AI" width={24} height={24} />
              ) : (
                <User className="w-4 h-4 text-white" />
              )}
            </div>
            <div className="flex flex-col gap-1">
              <div
                className={cn(
                  "rounded-2xl px-4 py-3 shadow-md",
                  msg.role === "assistant"
                    ? "bg-card border border-border rounded-tl-md"
                    : "bg-secondary text-white rounded-tr-md",
                )}
              >
                <div className="text-[13px] leading-relaxed markdown-content">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {msg.content}
                  </ReactMarkdown>
                </div>
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-white/10 flex flex-wrap gap-2">
                    {msg.attachments.map((att, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-1.5 px-2 py-1 rounded bg-black/10 text-[10px] font-medium"
                      >
                        {att.type === "image" ? (
                          <ImageIcon className="w-3 h-3" />
                        ) : (
                          <FileUp className="w-3 h-3" />
                        )}
                        <span className="truncate max-w-30">{att.name}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <p className="text-[10px] text-muted-foreground px-1">
                {msg.timestamp}
              </p>
            </div>
          </div>
        ))}
        {isTyping && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-white border border-border p-1 flex items-center justify-center">
              <Image src="/logo.png" alt="AI" width={24} height={24} />
            </div>
            <div className="bg-card border border-border rounded-2xl rounded-tl-md px-4 py-3 shadow-sm flex gap-1 items-center">
              <span className="w-1.5 h-1.5 rounded-full bg-secondary/40 animate-bounce [animation-delay:-0.3s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-secondary/40 animate-bounce [animation-delay:-0.15s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-secondary/40 animate-bounce" />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>
      {attachments.length > 0 && (
        <div className="px-6 py-2 border-t border-border bg-background flex flex-wrap gap-2">
          {attachments.map((att, i) => (
            <div
              key={i}
              className="flex items-center gap-2 px-2 py-1 rounded-lg bg-muted text-xs border border-border"
            >
              <span>{att.name}</span>
              <button
                onClick={() =>
                  setAttachments((prev) => prev.filter((_, idx) => idx !== i))
                }
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="px-4 pb-4 pt-2 shrink-0 bg-background border-t border-border">
        <div className="flex flex-col bg-background border border-border rounded-2xl shadow-lg focus-within:ring-2 focus-within:ring-primary/20 overflow-hidden">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={t.placeholder}
            className="w-full bg-transparent border-0 resize-y text-[13px] focus:outline-none min-h-30 max-h-100 p-4 custom-scrollbar"
          />
          <div className="flex items-center justify-between px-3 py-2 bg-slate-50/50 dark:bg-slate-900/20 border-t border-border/50">
            {}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowAttachMenu(!showAttachMenu)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-muted text-secondary hover:bg-secondary/5 text-[12px] font-medium transition-colors"
              >
                <Paperclip className="w-4 h-4" />
                <span>{t.attachFile}</span>
              </button>

              {showAttachMenu && (
                <button
                  onClick={() => {
                    fileInputRef.current?.click();
                    setShowAttachMenu(false);
                  }}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-background border border-border text-secondary hover:bg-muted text-[12px] font-medium transition-all animate-in fade-in slide-in-from-left-2 shadow-sm"
                >
                  <ImageIcon className="w-4 h-4 text-primary" />
                  <span>{t.fileOrImage}</span>
                </button>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileChange}
              multiple
            />

            <button
              onClick={handleSend}
              disabled={!input.trim() && attachments.length === 0}
              className="px-4 py-1.5 rounded-xl flex items-center gap-2 bg-primary text-white shadow-md hover:opacity-90 transition-all disabled:opacity-50 disabled:shadow-none font-bold text-[13px]"
            >
              <span>{t.send}</span>
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const translations = {
  pl: {
    welcome:
      "Witaj w AB Bechcicki! Jestem Twoim asystentem. W czym mogę Ci dzisiaj pomóc?",
    assistantName: "Asystent Sprzedaży",
    clearChat: "Wyczyść czat",
    endChat: "Zakończ sesję",
    placeholder: "Opisz swoje potrzeby...",
    voiceError: "Błąd mikrofonu.",
    voiceNetworkError: "Błąd sieci mikrofonu. Wymagane HTTPS.",
    attachFile: "Załącz",
    fileOrImage: "Plik / Zdjęcie",
    send: "Wyślij",
  },
  en: {
    welcome:
      "Welcome to AB Bechcicki! I am your assistant. How can I help you today?",
    assistantName: "Sales Assistant",
    clearChat: "Clear chat",
    endChat: "End Session",
    placeholder: "Describe your needs...",
    voiceError: "Mic error.",
    voiceNetworkError: "Mic error. HTTPS required.",
    attachFile: "Attach",
    fileOrImage: "File / Image",
    send: "Send",
  },
};
