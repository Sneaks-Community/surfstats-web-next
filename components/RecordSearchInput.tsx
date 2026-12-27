'use client';

import { Search, X } from 'lucide-react';

interface RecordSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  placeholder: string;
  /** Accessible label; defaults to the placeholder. */
  ariaLabel?: string;
  /** `compact`: inline, capped-width filter (map record tabs);
   * `full`: full-width search bar (player record tabs). */
  variant?: 'compact' | 'full';
}

/** Search input with a magnifier and clear button, shared by the map and player record tables;
 * the variants differ only in width. */
export default function RecordSearchInput({
  value,
  onChange,
  onClear,
  placeholder,
  ariaLabel,
  variant = 'compact',
}: RecordSearchInputProps) {
  return (
    <div className={variant === 'full' ? 'relative' : 'relative flex-1 min-w-48 max-w-xs'}>
      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
        <Search className="h-4 w-4 text-text-placeholder" />
      </div>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        className="block w-full pl-10 pr-9 py-2 border border-border rounded-md leading-5 bg-background-secondary text-text placeholder-text-placeholder focus:outline-none focus:bg-surface focus:border-border-focus focus:ring-1 focus:ring-border-focus sm:text-sm transition-colors"
      />
      {value && (
        <button
          onClick={onClear}
          aria-label="Clear search"
          className="absolute inset-y-0 right-0 pr-3 flex items-center text-text-placeholder hover:text-text"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
