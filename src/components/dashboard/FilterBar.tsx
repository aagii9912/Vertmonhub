'use client';

import { type ReactNode, type SelectHTMLAttributes, useId } from 'react';
import { ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { NativeSelect } from '@/components/ui/NativeSelect';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover';
import { fieldClass, fieldSizeClass } from '@/components/ui/field';

/** Нэг шүүлтүүр: нэр, одоогийн утга, сонголтууд. */
export interface FilterDef {
    key: string;
    label: string;
    value: string;
    onChange: (value: string) => void;
    options: [string, string][];
    /** «Шүүгээгүй» утга (анхдагч нь 'all') ба түүний нэр. */
    emptyValue?: string;
    emptyLabel?: string;
    /** Байнга хэрэглэдэг бол хайлтын хажууд ил, бусад нь «Шүүлтүүр» товчны цаана. */
    quick?: boolean;
}

interface FilterBarProps {
    search?: {
        value: string;
        onChange: (value: string) => void;
        placeholder?: string;
        label?: string;
    };
    /** Шүүлтүүрүүд: ил нь (`quick`) 1–2, үлдсэн нь нэг товчны цаана; идэвхтэй нь доор гарна. */
    filters?: (FilterDef | false | null | undefined)[];
    children?: ReactNode;
    rightSlot?: ReactNode;
    onClear?: () => void;
    /** `filters` ашиглавал өөрөө тооцно; `children` шүүлтүүрт гараар өгнө. */
    showClear?: boolean;
    className?: string;
}

const emptyOf = (filter: FilterDef) => filter.emptyValue ?? 'all';
const isActive = (filter: FilterDef) => filter.value !== emptyOf(filter);
const activeText = (filter: FilterDef) => filter.options.find(([key]) => key === filter.value)?.[1] ?? filter.value;

export function FilterBar({ search, filters, children, rightSlot, onClear, showClear, className }: FilterBarProps) {
    const defs = (filters ?? []).filter((filter): filter is FilterDef => !!filter);
    const quick = defs.filter(filter => filter.quick);
    const rest = defs.filter(filter => !filter.quick);
    const restActive = rest.filter(isActive);
    const clearVisible = !!onClear && (showClear ?? defs.some(isActive));
    return (
        <div className={cn('mb-4 flex flex-col gap-3', className)}>
            <div className="flex flex-wrap items-center gap-2.5">
                {search && (
                    <div className="relative min-w-0 flex-1 basis-64 md:max-w-sm">
                        <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-muted-foreground" />
                        <input
                            type="search"
                            aria-label={search.label || search.placeholder || 'Хайх'}
                            value={search.value}
                            onChange={(e) => search.onChange(e.target.value)}
                            placeholder={search.placeholder || 'Хайх...'}
                            className={cn(fieldClass, fieldSizeClass, 'pl-10.5')}
                        />
                    </div>
                )}
                {quick.map(filter => (
                    <FilterChip key={filter.key} value={filter.value} onChange={filter.onChange} label={filter.label}
                        options={filter.options} emptyValue={emptyOf(filter)} emptyLabel={filter.emptyLabel} />
                ))}
                {children}
                {rest.length > 0 && <FilterPanel filters={rest} activeCount={restActive.length} />}
                {clearVisible && restActive.length === 0 && <ClearButton onClick={onClear} />}
                {rightSlot && <div className="ml-auto flex shrink-0 items-center gap-2.5">{rightSlot}</div>}
            </div>
            {restActive.length > 0 && (
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Идэвхтэй шүүлтүүр">
                    {restActive.map(filter => (
                        <button
                            key={filter.key}
                            type="button"
                            aria-label={`${filter.label}: ${activeText(filter)} — шүүлтийг авах`}
                            onClick={() => filter.onChange(emptyOf(filter))}
                            className="inline-flex h-9 max-w-full items-center gap-2 rounded-full bg-brand-soft pl-3.5 pr-2.5 text-xs font-medium text-brand-strong transition-colors hover:bg-surface-3"
                        >
                            <span className="truncate">{filter.label}: {activeText(filter)}</span>
                            <X aria-hidden="true" className="size-4 shrink-0" />
                        </button>
                    ))}
                    {clearVisible && <ClearButton onClick={onClear} />}
                </div>
            )}
        </div>
    );
}

function ClearButton({ onClick }: { onClick?: () => void }) {
    return <Button type="button" variant="ghost" size="sm" onClick={onClick}><X aria-hidden="true" />Цэвэрлэх</Button>;
}

/** «Шүүлтүүр (2)» — ховор хэрэглэдэг шүүлтүүрүүд нэртэйгээ нэг дор. */
function FilterPanel({ filters, activeCount }: { filters: FilterDef[]; activeCount: number }) {
    const id = useId();
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button type="button" variant="secondary" className="h-11">
                    <SlidersHorizontal aria-hidden="true" />
                    Шүүлтүүр
                    {activeCount > 0 && <span className="num rounded-full bg-brand-soft px-2 text-xs text-brand-strong">{activeCount}</span>}
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="flex max-h-[70vh] w-[22rem] flex-col gap-4 overflow-y-auto" aria-label="Шүүлтүүр">
                {filters.map(filter => (
                    <div key={filter.key} className="flex flex-col gap-1.5">
                        <label htmlFor={`${id}-${filter.key}`} className="text-sm font-medium text-foreground">{filter.label}</label>
                        <NativeSelect id={`${id}-${filter.key}`} value={filter.value} onChange={event => filter.onChange(event.target.value)}>
                            <option value={emptyOf(filter)}>{filter.emptyLabel ?? 'Бүгд'}</option>
                            {filter.options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                        </NativeSelect>
                    </div>
                ))}
            </PopoverContent>
        </Popover>
    );
}

/** Ил шүүлтүүр: дарахад төхөөрөмжийн сонголтын цэс нээгдэнэ, сонгосон утга нь товчин дээрээ бичигдэнэ. */
export function FilterChip({ value, onChange, label, options, emptyValue = 'all', emptyLabel = 'Бүгд' }: {
    value: string; onChange: (value: string) => void; label: string; options: [string, string][]; emptyValue?: string; emptyLabel?: string;
}) {
    const active = value !== emptyValue;
    return <label className={cn('relative inline-flex h-11 max-w-full items-center rounded-md border pl-3.5 pr-10 text-sm transition-colors focus-ring', active ? 'border-brand bg-brand-soft font-medium text-brand-strong' : 'border-control bg-surface text-fg-2 hover:border-fg-2')}>
        <span className="pointer-events-none truncate whitespace-nowrap">{active ? `${label}: ${options.find(option => option[0] === value)?.[1] ?? value}` : label}</span>
        <select value={value} onChange={event => onChange(event.target.value)} className="absolute inset-0 w-full cursor-pointer opacity-0" aria-label={label}>
            <option value={emptyValue}>{emptyLabel}</option>
            {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3.5 size-4" />
    </label>;
}

interface FilterSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
    label?: string;
}

/** Нэр нь хажуудаа бичигдсэн сонголт (олон сонголттой, нэр нь заавал харагдах үед). */
export function FilterSelect({ label, className, children, ...props }: FilterSelectProps) {
    return (
        <label className="flex items-center gap-2.5 text-sm">
            {label && <span className="whitespace-nowrap text-muted-foreground">{label}</span>}
            <NativeSelect className={className} wrapperClassName="w-auto min-w-36" {...props}>{children}</NativeSelect>
        </label>
    );
}
