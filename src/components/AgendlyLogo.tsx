import { cn } from "@/lib/utils";

interface AgendlyLogoProps {
  className?: string;
  inverted?: boolean;
  size?: "sm" | "md" | "lg";
}

export function AgendlyLogo({ className, inverted = false, size = "md" }: AgendlyLogoProps) {
  const iconSize = size === "sm" ? 22 : size === "lg" ? 32 : 26;
  const textSize = size === "sm" ? "text-xl" : size === "lg" ? "text-3xl" : "text-2xl";

  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M16 4C9.373 4 4 9.373 4 16C4 22.627 9.373 28 16 28C19.8 28 23.18 26.23 25.38 23.47C23.56 24.44 21.48 25 19.27 25C12.95 25 7.82 19.87 7.82 13.55C7.82 9.75 9.68 6.38 12.54 4.31C13.66 4.1 14.81 4 16 4Z"
          fill="var(--saffron)"
        />
        <circle cx="20.5" cy="14.5" r="5" fill={inverted ? "var(--ivory)" : "var(--plum)"} />
      </svg>
      <span
        className={cn(
          "font-display tracking-tight leading-none",
          textSize,
          inverted ? "text-plum-foreground" : "text-plum",
        )}
      >
        agendly
      </span>
    </span>
  );
}