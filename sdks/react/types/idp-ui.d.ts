import type * as React from "react";

export interface MetadataItem {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export type StatusTone = "nominal" | "warning" | "danger" | "neutral";

export declare function Button(
  props: React.ComponentProps<"button"> & {
    variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
    size?: "default" | "sm" | "lg" | "icon";
    asChild?: boolean;
  },
): React.JSX.Element;
export declare function Badge(
  props: React.ComponentProps<"span"> & {
    variant?: "default" | "secondary" | "destructive" | "outline";
    asChild?: boolean;
  },
): React.JSX.Element;
export declare function Card(props: React.ComponentProps<"div">): React.JSX.Element;
export declare function CardHeader(props: React.ComponentProps<"div">): React.JSX.Element;
export declare function CardTitle(props: React.ComponentProps<"div">): React.JSX.Element;
export declare function CardDescription(props: React.ComponentProps<"div">): React.JSX.Element;
export declare function CardAction(props: React.ComponentProps<"div">): React.JSX.Element;
export declare function CardContent(props: React.ComponentProps<"div">): React.JSX.Element;
export declare function CardFooter(props: React.ComponentProps<"div">): React.JSX.Element;
export declare function Input(props: React.ComponentProps<"input">): React.JSX.Element;
export declare function Label(props: React.ComponentProps<"label">): React.JSX.Element;
export declare function MetadataRow(props: { items: MetadataItem[]; className?: string }): React.JSX.Element | null;
export declare function StatusText(props: { tone: StatusTone; label: string; className?: string }): React.JSX.Element;
export declare function SegmentedTabs<T extends string>(props: {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (next: T) => void;
  className?: string;
}): React.JSX.Element;
export declare function SectionHeader(props: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}): React.JSX.Element;
export declare function StatePanel(props: {
  mode: "loading" | "empty" | "error";
  title?: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  skeletonRows?: number;
}): React.JSX.Element;
export declare function Modal(props: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}): React.JSX.Element | null;
export declare function StepUpModal(props: {
  open: boolean;
  reason?: string | null;
  loading?: boolean;
  error?: string | null;
  onSubmit: (code: string) => void | Promise<void>;
  onCancel: () => void;
}): React.JSX.Element | null;
export declare function cn(...inputs: unknown[]): string;
export declare function formatIsoDateTime(value?: string | null): string;
