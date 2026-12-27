import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  code?: string;
  group?: string;
  keywords?: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  clearValue?: string;
  showGroupFilters?: boolean;
  className?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  ariaLabel?: string;
  minWidth?: number;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  value,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
  emptyText,
  clearable = false,
  clearValue = '',
  showGroupFilters = false,
  className = '',
  size = 'sm',
  disabled = false,
  ariaLabel,
  minWidth = 220,
}) => {
  const { locale } = useAuth();
  const isAr = locale === 'ar-LY';
  const listboxId = useId();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeGroup, setActiveGroup] = useState<string>('ALL');
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value]
  );

  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const opt of options) {
      if (opt.group) set.add(opt.group);
    }
    return Array.from(set);
  }, [options]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options.filter((opt) => {
      if (activeGroup !== 'ALL' && opt.group !== activeGroup) return false;
      if (!q) return true;
      const haystack = [opt.label, opt.sublabel, opt.code, opt.group, opt.keywords, opt.value]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [activeGroup, options, query]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const desiredWidth = Math.max(rect.width, minWidth);
    const maxAllowedWidth = Math.min(desiredWidth, viewportW - 24);
    const spaceBelow = viewportH - rect.bottom;
    const openUpward = spaceBelow < 260 && rect.top > spaceBelow;

    let left = isAr ? rect.right - maxAllowedWidth : rect.left;
    if (left < 12) left = 12;
    if (left + maxAllowedWidth > viewportW - 12) {
      left = Math.max(12, viewportW - maxAllowedWidth - 12);
    }

    setMenuStyle({
      position: 'fixed',
      top: openUpward ? undefined : rect.bottom + 4,
      bottom: openUpward ? viewportH - rect.top + 4 : undefined,
      left,
      width: maxAllowedWidth,
      zIndex: 9999,
    });
  }, [isAr, minWidth]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    setHighlightedIdx(0);
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);

    const handleScrollOrResize = () => updatePosition();
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery('');
    setActiveGroup('ALL');
  }, []);

  const handleSelect = (opt: SearchableOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    closeMenu();
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!disabled) setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
      triggerRef.current?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        filteredOptions.length === 0 ? 0 : (prev + 1) % filteredOptions.length
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        filteredOptions.length === 0
          ? 0
          : (prev - 1 + filteredOptions.length) % filteredOptions.length
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[highlightedIdx];
      if (target && !target.disabled) {
        handleSelect(target);
      }
    }
  };

  const sizeCls =
    size === 'md'
      ? 'min-h-[44px] sm:min-h-[40px] px-3 py-2 text-sm rounded-lg'
      : 'min-h-[40px] sm:min-h-0 px-2.5 py-2 sm:py-1.5 text-xs rounded-lg';

  const hasClearableSelection = clearable && value !== clearValue && value !== '';
  const activeOptionId =
    open && filteredOptions[highlightedIdx]
      ? `${listboxId}-opt-${highlightedIdx}`
      : undefined;

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-label={ariaLabel || placeholder || (isAr ? 'اختر من القائمة' : 'Select an option')}
        onKeyDown={handleKeyDown}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        className={`w-full flex items-center justify-between gap-2 border border-slate-300 bg-white text-start text-slate-900 hover:border-slate-400 focus:border-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-800/30 disabled:bg-slate-100 disabled:text-slate-500 transition-colors ${sizeCls} ${
          hasClearableSelection && !disabled ? 'pe-8' : ''
        }`}
      >
        <span className="min-w-0 flex-1 truncate flex items-center gap-1.5">
          {selectedOption ? (
            <>
              {selectedOption.code && (
                <span className="font-mono text-[11px] text-emerald-800 font-semibold shrink-0">
                  {selectedOption.code}
                </span>
              )}
              <span className="truncate font-medium">{selectedOption.label}</span>
            </>
          ) : (
            <span className="truncate text-slate-600">
              {placeholder || (isAr ? 'اختر من القائمة...' : 'Select an option...')}
            </span>
          )}
        </span>

        <ChevronDown
          aria-hidden="true"
          className={`w-3.5 h-3.5 text-slate-600 shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {hasClearableSelection && !disabled && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onChange(clearValue);
            triggerRef.current?.focus();
          }}
          className="absolute top-1/2 -translate-y-1/2 end-7 rounded p-1.5 sm:p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          aria-label={isAr ? 'مسح الاختيار' : 'Clear selection'}
        >
          <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
        </button>
      )}

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            style={menuStyle}
            dir={isAr ? 'rtl' : 'ltr'}
            onKeyDown={handleKeyDown}
            className="rounded-lg border border-slate-300 bg-white shadow-lg overflow-hidden"
          >
            {/* In-Dropdown Search Header */}
            <div className="border-b border-slate-200 bg-slate-50 p-2 space-y-2">
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="w-3.5 h-3.5 text-slate-600 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightedIdx(0);
                  }}
                  aria-label={
                    searchPlaceholder ||
                    (isAr ? 'البحث في خيارات القائمة' : 'Search dropdown options')
                  }
                  placeholder={
                    searchPlaceholder ||
                    (isAr ? 'اكتب للبحث الفوري...' : 'Type to search...')
                  }
                  className="w-full rounded-md border border-slate-300 bg-white ps-8 pe-8 py-2 sm:py-1.5 text-sm sm:text-xs text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
                {query && (
                  <button
                    type="button"
                    aria-label={isAr ? 'مسح نص البحث' : 'Clear search query'}
                    onClick={() => {
                      setQuery('');
                      setHighlightedIdx(0);
                      searchInputRef.current?.focus();
                    }}
                    className="absolute top-1/2 -translate-y-1/2 end-2 p-1 sm:p-0 text-slate-600 hover:text-slate-900"
                  >
                    <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" aria-hidden="true" />
                  </button>
                )}
              </div>

              {showGroupFilters && groups.length > 1 && (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveGroup('ALL');
                      setHighlightedIdx(0);
                    }}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                      activeGroup === 'ALL'
                        ? 'border-emerald-700 bg-emerald-800 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? `الكل (${options.length})` : `All (${options.length})`}
                  </button>
                  {groups.map((grp) => (
                    <button
                      key={grp}
                      type="button"
                      onClick={() => {
                        setActiveGroup(grp);
                        setHighlightedIdx(0);
                      }}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                        activeGroup === grp
                          ? 'border-emerald-700 bg-emerald-800 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {grp}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Filtered Options Listbox */}
            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel || placeholder || (isAr ? 'الخيارات المتاحة' : 'Available options')}
              className="max-h-60 overflow-y-auto divide-y divide-slate-100"
            >
              {filteredOptions.length === 0 ? (
                <div className="py-5 px-3 text-center text-xs text-slate-600">
                  {emptyText ||
                    (isAr ? 'لا توجد خيارات مطابقة لبحثك.' : 'No matching options found.')}
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightedIdx;
                  return (
                    <button
                      id={`${listboxId}-opt-${idx}`}
                      key={`${opt.value}-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`w-full flex items-start justify-between gap-2 px-3 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-start text-xs transition-colors ${
                        opt.disabled
                          ? 'opacity-50 cursor-not-allowed bg-slate-50'
                          : isSelected
                            ? 'bg-emerald-50 text-emerald-950 font-medium'
                            : isHighlighted
                              ? 'bg-slate-100 text-slate-900'
                              : 'bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {opt.code && (
                            <span className="font-mono text-[11px] font-semibold text-emerald-800 shrink-0">
                              {opt.code}
                            </span>
                          )}
                          <span className="truncate">{opt.label}</span>
                        </div>
                        {(opt.sublabel || opt.group) && (
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {opt.sublabel}
                            {opt.sublabel && opt.group ? ' · ' : ''}
                            {opt.group}
                          </div>
                        )}
                      </div>
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-emerald-800 shrink-0 mt-0.5" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer Match Count */}
            <div className="border-t border-slate-200 bg-slate-50 px-3 py-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
              <span>
                {isAr
                  ? `عرض ${filteredOptions.length} من ${options.length}`
                  : `Showing ${filteredOptions.length} of ${options.length}`}
              </span>
              <span>ESC</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
