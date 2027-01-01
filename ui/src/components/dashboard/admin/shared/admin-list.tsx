"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, Input, Select, Table } from "antd";
import type { TableColumnsType } from "antd";
import { Search } from "lucide-react";
import { api } from "@/lib/api";
import type { ListMeta } from "@/lib/platform-api";
import { useQuery } from "@/hooks/use-query";

export interface ListFilter { name: string; label: string; options: Array<{ value: string; label: string }>; width?: number }

interface Props<T> {
    label: string;
    endpoint: string;
    columns: TableColumnsType<T>;
    searchPlaceholder?: string;
    filters?: ListFilter[];
    /** Always sent, whatever the visitor selects. */
    params?: Record<string, string>;
    initialFilters?: Record<string, string>;
    emptyText?: string;
    /** Change it to load the current page again. */
    version?: number;
    onRowClick?: (row: T) => void;
    header?: (meta: ListMeta) => ReactNode;
}

/** A searchable, filterable list that loads one page at a time from the API. */
export function AdminList<T extends { _id: string }>({ label, endpoint, columns, searchPlaceholder, filters = [], params = {}, initialFilters = {}, emptyText = "Nothing to show yet.", version = 0, onRowClick, header }: Props<T>) {
    const [text, setText] = useState("");
    const [view, setView] = useState({ page: 1, limit: 20, search: "", filters: initialFilters });
    useEffect(() => {
        const timer = setTimeout(() => setView((v) => (v.search === text.trim() ? v : { ...v, search: text.trim(), page: 1 })), 350);
        return () => clearTimeout(timer);
    }, [text]);

    const request = { ...params, ...view.filters, search: view.search, page: view.page, limit: view.limit };
    const query = useQuery(JSON.stringify([endpoint, request, version]), () => api.list<T>(endpoint, request) as Promise<{ data: T[]; meta: ListMeta }>);
    const filtered = !!view.search || Object.values(view.filters).some(Boolean);

    return (
        <div className="space-y-6">
            {query.data && header?.(query.data.meta)}
            <section aria-label={label} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-zinc-800 dark:bg-[#121316] sm:p-5">
                {(searchPlaceholder || filters.length > 0) && (
                    <div className="mb-4 flex flex-wrap gap-3">
                        {searchPlaceholder && <Input allowClear maxLength={100} value={text} onChange={(e) => setText(e.target.value)} prefix={<Search size={16} aria-hidden />} placeholder={searchPlaceholder} aria-label={searchPlaceholder} className="w-full! sm:w-72!" />}
                        {filters.map((f) => (
                            <Select key={f.name} allowClear aria-label={f.label} placeholder={f.label} options={f.options} value={view.filters[f.name] || undefined} style={{ minWidth: f.width || 160 }}
                                onChange={(value) => setView((v) => ({ ...v, page: 1, filters: { ...v.filters, [f.name]: value || "" } }))} />
                        ))}
                    </div>
                )}
                {query.error ? (
                    <div role="alert" className="py-10 text-center"><p className="mb-4 text-slate-600 dark:text-zinc-300">{query.error}</p><Button type="primary" onClick={query.reload}>Try again</Button></div>
                ) : (
                    <Table<T>
                        rowKey="_id" size="middle" columns={columns} dataSource={query.data?.data} loading={query.loading} scroll={{ x: "max-content" }}
                        locale={{ emptyText: query.loading ? " " : filtered ? "No results match your search." : emptyText }}
                        onRow={onRowClick && ((row) => ({ onClick: () => onRowClick(row), className: "cursor-pointer" }))}
                        pagination={{
                            current: view.page, pageSize: view.limit, total: query.data?.meta?.total || 0, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100], hideOnSinglePage: (query.data?.meta?.total || 0) <= 10,
                            showTotal: (total) => `${total.toLocaleString("en-US")} total`,
                            onChange: (page, limit) => setView((v) => ({ ...v, page: limit === v.limit ? page : 1, limit })),
                        }}
                    />
                )}
            </section>
        </div>
    );
}
