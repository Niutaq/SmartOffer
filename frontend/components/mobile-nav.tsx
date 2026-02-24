import { MessageSquare, FileText } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MobileNavProps {
  activePanel: "quote" | "chat";
  onPanelChange: (p: "quote" | "chat") => void;
  quoteActive: boolean;
  lang: "pl" | "en";
}

export function MobileNav({
  activePanel,
  onPanelChange,
  quoteActive,
}: MobileNavProps) {
  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 bg-background/80 backdrop-blur-md border-t border-border z-30">
      <div className="flex items-center h-14">
        <button
          onClick={() => onPanelChange("chat")}
          className={cn(
            "flex-1 flex flex-col items-center justify-center gap-0.5 h-full transition-colors",
            activePanel === "chat" ? "text-primary" : "text-muted-foreground",
          )}
        >
          <MessageSquare className="w-5 h-5" />
          <span className="text-[10px] font-semibold">Czat</span>
        </button>
        <button
          onClick={() => onPanelChange("quote")}
          className={cn(
            "flex-1 flex flex-col items-center justify-center gap-0.5 h-full transition-colors relative",
            activePanel === "quote" ? "text-primary" : "text-muted-foreground",
          )}
        >
          <FileText className="w-5 h-5" />
          <span className="text-[10px] font-semibold">Oferta</span>
          {quoteActive && (
            <span className="absolute top-2 right-1/2 translate-x-5 w-2 h-2 rounded-full bg-primary" />
          )}
        </button>
      </div>
    </div>
  );
}
