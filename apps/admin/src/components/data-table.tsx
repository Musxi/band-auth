import type { ReactNode } from "react";
import { Search } from "lucide-react";
import { Badge, Button, Input } from "@idp/ui";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  cell: (row: T) => ReactNode;
}

interface DataTableProps<T> {
  columns: readonly DataTableColumn<T>[];
  data: readonly T[];
  rowKey: (row: T) => string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  toolbarExtra?: ReactNode;
  totalLabel?: string;
  emptyTitle: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  selectedKey?: string;
  onRowClick?: (row: T) => void;
  footerHint?: string;
  hidePagination?: boolean;
}

export function DataTable<T>({
  columns,
  data,
  rowKey,
  searchValue,
  onSearchChange,
  searchPlaceholder = "搜索…",
  toolbarExtra,
  totalLabel,
  emptyTitle,
  emptyDescription,
  emptyAction,
  selectedKey,
  onRowClick,
  footerHint,
  hidePagination = false,
}: DataTableProps<T>) {
  return (
    <div className="space-y-3">
      {(onSearchChange || toolbarExtra || totalLabel) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {onSearchChange && (
              <div className="relative min-w-[200px] max-w-sm flex-1">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  className="pl-8"
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder.replace(/[….]+$/u, "") || "搜索"}
                  value={searchValue ?? ""}
                  onChange={(e) => onSearchChange(e.target.value)}
                />
              </div>
            )}
            {toolbarExtra}
          </div>
          {totalLabel && (
            <Badge variant="secondary" className="shrink-0">
              {totalLabel}
            </Badge>
          )}
        </div>
      )}

      <div className="overflow-x-auto rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              {columns.map((col) => (
                <TableHead
                  key={col.key}
                  className={col.align === "right" ? "text-right whitespace-nowrap" : "whitespace-nowrap"}
                >
                  {col.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columns.length} className="py-10 text-center">
                  <div className="text-sm font-medium text-foreground">{emptyTitle}</div>
                  {emptyDescription && (
                    <div className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                      {emptyDescription}
                    </div>
                  )}
                  {searchValue && onSearchChange ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={() => onSearchChange("")}
                    >
                      清空搜索条件
                    </Button>
                  ) : (
                    emptyAction && <div className="mt-3">{emptyAction}</div>
                  )}
                </TableCell>
              </TableRow>
            ) : (
              data.map((row) => {
                const key = rowKey(row);
                const selected = selectedKey !== undefined && selectedKey === key;
                return (
                  <TableRow
                    key={key}
                    data-state={selected ? "selected" : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (
                              (e.key === "Enter" || e.key === " ") &&
                              e.target === e.currentTarget
                            ) {
                              e.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                    className={
                      onRowClick
                        ? "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        : undefined
                    }
                  >
                    {columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={col.align === "right" ? "text-right" : undefined}
                      >
                        {col.cell(row)}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {footerHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{footerHint}</span>
          {!hidePagination && (
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" disabled>
                上一页
              </Button>
              <Button variant="outline" size="sm" disabled>
                下一页
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
