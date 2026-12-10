import { useState, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog.js";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../ui/tabs.js";

/** Tabs retain independent sessions and only initialize saved-report workflows after first opening. */
export function ExportDialog({
  disabled,
  onClose,
  onCloseFocus,
  renderSession,
  initialMode = "table",
}: {
  disabled?: boolean;
  onClose: () => void;
  onCloseFocus?: () => void;
  initialMode?: "table" | "report";
  renderSession: (mode: "table" | "report") => ReactNode;
}) {
  const [tab, setTab] = useState(initialMode),
    [reportsOpened, setReportsOpened] = useState(initialMode === "report");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        inert={disabled}
        aria-busy={disabled}
        aria-label="Export table"
        className="flex h-[min(52rem,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-4xl"
        onCloseAutoFocus={(event) => {
          if (onCloseFocus) {
            event.preventDefault();
            onCloseFocus();
          }
        }}
      >
        <DialogHeader className="shrink-0 border-b bg-muted/40 px-5 py-5 pr-12 text-left sm:px-6 sm:pr-12">
          <DialogTitle className="mb-0 text-xl">Export table</DialogTitle>
          <DialogDescription>
            Export the current table or run a saved export template.
          </DialogDescription>
        </DialogHeader>
        <Tabs
          className="min-h-0 flex-1 gap-0"
          value={tab}
          onValueChange={(value) => {
            if (value === "table" || value === "report") setTab(value);
            if (value === "report") setReportsOpened(true);
          }}
        >
          <div className="shrink-0 border-b px-5 py-3 sm:px-6">
            <TabsList aria-label="Export mode" className="w-full sm:w-auto">
              <TabsTrigger value="table">Export table</TabsTrigger>
              <TabsTrigger value="report">Run report</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent
            className="flex min-h-0 flex-1 data-[state=inactive]:hidden"
            value="table"
            forceMount
            hidden={tab !== "table"}
          >
            {renderSession("table")}
          </TabsContent>
          <TabsContent
            className="flex min-h-0 flex-1 data-[state=inactive]:hidden"
            value="report"
            forceMount
            hidden={tab !== "report"}
          >
            {reportsOpened && renderSession("report")}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
