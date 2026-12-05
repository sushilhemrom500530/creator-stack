"use client";

import { useEffect, useRef, useState } from "react";
import { Modal, Spin } from "antd";
import { Download, FileText, FolderOpen, Image as ImageIcon, RefreshCw, Search, Trash2, UploadCloud, Video, Music2 } from "lucide-react";
import { socialAccountsApi, uploadsApi, type UploadedMedia } from "@/lib/api";
import { Input, Select } from "@/components/reuseable/form-controls";
import WorkspaceContent from "../shared/workspace-content";
import { LIBRARY_ACCEPT, LIBRARY_MIME_TYPES, MAX_UPLOAD_BYTES } from "./file-rules";

const control = "btn inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-zinc-700";
const muted = "text-slate-500 dark:text-zinc-400";
const formatSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`;
const kind = (file: UploadedMedia) => file.mimeType.startsWith("image/") ? "image" : file.mimeType.startsWith("video/") ? "video" : file.mimeType.startsWith("audio/") ? "audio" : "raw";
const safeUrl = (file: UploadedMedia) => {
    const url = file.secureUrl || file.url;
    try { return new URL(url).protocol === "https:" || new URL(url).protocol === "http:" ? url : ""; } catch { return ""; }
};
type Gallery = Awaited<ReturnType<typeof uploadsApi.getGallery>>;
type Summary = Awaited<ReturnType<typeof uploadsApi.getSummary>>;

function Library({ workspaceId }: { workspaceId: string }) {
    const [accountId, setAccountId] = useState("");
    const [accounts, setAccounts] = useState<{ _id: string; accountName: string; platform: string }[]>([]);
    const [accountError, setAccountError] = useState("");
    const [tab, setTab] = useState("all");
    const [search, setSearch] = useState("");
    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [revision, setRevision] = useState(0);
    const [state, setState] = useState<{ key: string; gallery: Gallery; summary: Summary } | null>(null);
    const [error, setError] = useState<{ key: string; message: string } | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [preview, setPreview] = useState<UploadedMedia | null>(null);
    const [deleting, setDeleting] = useState<UploadedMedia | null>(null);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [deleteError, setDeleteError] = useState("");
    const [notice, setNotice] = useState("");
    const [upload, setUpload] = useState<{ name: string; progress: number; index: number; total: number } | null>(null);
    const [uploadErrors, setUploadErrors] = useState<string[]>([]);
    const input = useRef<HTMLInputElement>(null);
    const uploadController = useRef<AbortController | null>(null);
    const key = `${workspaceId}:${accountId}:${tab}:${query}:${page}`;
    const data = state?.key === key ? state.gallery : null;
    const summary = state?.key === key ? state.summary : undefined;

    useEffect(() => {
        let active = true;
        socialAccountsApi.getAccounts(workspaceId).then((rows) => {
            if (active) { setAccounts(rows); setAccountError(""); }
        }).catch((err) => { if (active) setAccountError(err instanceof Error ? err.message : "Could not load accounts."); });
        return () => { active = false; };
    }, [workspaceId, revision]);

    useEffect(() => {
        const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
        return () => clearTimeout(timer);
    }, [search]);
    useEffect(() => () => uploadController.current?.abort(), []);
    useEffect(() => {
        const controller = new AbortController();
        let pending = false;
        async function refresh() {
            if (pending || document.hidden) return;
            pending = true; setRefreshing(true);
            try {
                const params = { workspaceId, accountId: accountId || undefined, resourceType: tab, search: query, page, limit: 24 };
                const [gallery, summary] = await Promise.all([
                    uploadsApi.getGallery(params, controller.signal),
                    uploadsApi.getSummary(workspaceId, controller.signal, accountId || undefined),
                ]);
                if (!controller.signal.aborted) {
                    if (page > Math.max(1, gallery.meta.totalPages)) { setPage(Math.max(1, gallery.meta.totalPages)); return; }
                    setState({ key, gallery, summary }); setError(null);
                }
            } catch (err) { if (!controller.signal.aborted) setError({ key, message: err instanceof Error ? err.message : "Could not load your media." }); }
            finally { pending = false; if (!controller.signal.aborted) setRefreshing(false); }
        }
        void refresh();
        const timer = setInterval(refresh, 60_000);
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => { controller.abort(); clearInterval(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
    }, [workspaceId, accountId, tab, query, page, key, revision]);

    async function uploadFiles(files: File[]) {
        if (!files.length || uploadController.current) return;
        const controller = new AbortController(); uploadController.current = controller;
        setUploadErrors([]); setNotice("");
        let completed = 0;
        const errors: string[] = [];
        try {
            for (const [index, file] of files.entries()) {
                if (controller.signal.aborted) break;
                if (!LIBRARY_MIME_TYPES.includes(file.type) || !file.size || file.size > MAX_UPLOAD_BYTES) {
                    errors.push(`${file.name}: choose a supported image, video, audio file or document up to 100 MB.`); continue;
                }
                setUpload({ name: file.name, progress: 0, index: index + 1, total: files.length });
                try {
                    await uploadsApi.uploadCloudinary(file, workspaceId, { signal: controller.signal, onProgress: (progress) => { if (!controller.signal.aborted) setUpload({ name: file.name, progress, index: index + 1, total: files.length }); } });
                    completed++;
                } catch (err) { if (!controller.signal.aborted) errors.push(`${file.name}: ${err instanceof Error ? err.message : "Upload failed."}`); }
            }
        } finally {
            uploadController.current = null;
            if (!controller.signal.aborted) { setUpload(null); setUploadErrors(errors); setNotice(completed ? `${completed} file${completed === 1 ? "" : "s"} added to the shared workspace library.` : ""); setPage(1); setRevision((r) => r + 1); }
        }
    }

    async function confirmDelete() {
        if (!deleting || deleteBusy) return;
        setDeleteBusy(true); setDeleteError("");
        try {
            await uploadsApi.deleteMedia(deleting._id);
            setNotice(`${deleting.originalName} deleted.`);
            if (preview?._id === deleting._id) setPreview(null);
            setDeleting(null);
            // Hide only after storage confirms deletion; the next request reconciles counts.
            setState((current) => current ? { ...current, gallery: { ...current.gallery, data: current.gallery.data.filter((f) => f._id !== deleting._id) } } : current);
            if (data?.data.length === 1 && page > 1) setPage(page - 1);
            else setRevision((r) => r + 1);
        } catch (err) { setDeleteError(err instanceof Error ? err.message : "Could not delete this file."); }
        finally { setDeleteBusy(false); }
    }

    return <div className="space-y-6 p-4 text-slate-800 sm:p-6 dark:text-zinc-100">
        <header className="card flex flex-wrap items-center justify-between gap-5 p-6 dark:bg-[#1A1D21]">
            <div><p className="mb-2 text-xs font-semibold uppercase tracking-widest text-primary">Your content, organized</p><h1 className="text-2xl font-bold tracking-tight">Media library</h1><p className={`mt-2 text-sm ${muted}`}>Every file uploaded in this workspace, including your post attachments.</p></div>
            <div className="flex gap-2"><button className={control} aria-label="Refresh media" disabled={refreshing} onClick={() => setRevision((r) => r + 1)}><RefreshCw size={16} className={refreshing ? "animate-spin" : ""} /></button><button className="btn inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50" disabled={!!upload} onClick={() => input.current?.click()}><UploadCloud size={18} /> Upload media</button><Input ref={input} type="file" multiple accept={LIBRARY_ACCEPT} aria-label="Upload media files" className="hidden" onChange={(e) => { void uploadFiles(Array.from(e.target.files || [])); e.target.value = ""; }} /></div>
        </header>
        <div className="space-y-2">
            <label className="flex flex-wrap items-center gap-3 text-sm font-medium">Connected account
                <Select aria-label="Connected account" value={accountId} className={control} onChange={(e) => { setAccountId(e.target.value); setPage(1); setPreview(null); }}>
                    <option value="">All workspace media</option>
                    {accounts.map((account) => <option key={account._id} value={account._id}>{account.accountName} ({account.platform})</option>)}
                </Select>
            </label>
            <p className={`text-sm ${muted}`}>{accountId ? "Showing files attached to this account's posts." : "All uploads are shared across this workspace."} New uploads appear under All workspace media until you attach them to a post. Deleting a file removes it for the entire workspace.</p>
            {accountId && <button className={control} onClick={() => { setAccountId(""); setPage(1); }}>View all workspace media</button>}
            {accountError && <p role="alert">{accountError} <button className="btn underline" onClick={() => setRevision((r) => r + 1)}>Retry accounts</button></p>}
        </div>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[
            { label: "All files", value: summary?.total, icon: FolderOpen, tab: "all" },
            { label: "Images", value: summary?.images, icon: ImageIcon, tab: "image" },
            { label: "Videos", value: summary?.videos, icon: Video, tab: "video" },
            { label: "Other files", value: summary?.documents, icon: FileText, tab: "raw" },
        ].map((item) => <button key={item.tab} aria-pressed={tab === item.tab} className="btn card p-5 text-left dark:bg-[#1A1D21]" onClick={() => { setTab(item.tab); setPage(1); }}><div className={`flex items-center justify-between text-sm ${muted}`}><span>{item.label}</span><item.icon size={19} className="text-primary" /></div><p className="mt-4 text-3xl font-semibold tabular-nums">{item.value?.toLocaleString() ?? "—"}</p></button>)}</div>
        {notice && <p role="status" className="rounded-xl bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
        {upload && <div role="status" className="card p-5 dark:bg-[#1A1D21]"><p className="text-sm font-medium">Uploading {upload.index} of {upload.total}: {upload.name}</p><progress className="mt-3 h-2 w-full accent-purple-500" max={100} value={upload.progress} aria-label="Upload progress" /><p className={`mt-2 text-xs ${muted}`}>{upload.progress}% · Files become available after storage finishes.</p></div>}
        {!!uploadErrors.length && <div role="alert" className="rounded-xl bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">{uploadErrors.map((e, i) => <p key={i}>{e}</p>)}</div>}
        <section className="card space-y-4 p-4 dark:bg-[#1A1D21]">
            <div className="flex flex-wrap items-center justify-between gap-4"><div role="group" aria-label="Media type" className="flex flex-wrap gap-2">{[{ id: "all", label: "All assets" }, { id: "image", label: "Images" }, { id: "video", label: "Videos" }, { id: "raw", label: "Other files" }].map((t) => <button key={t.id} aria-pressed={tab === t.id} onClick={() => { setTab(t.id); setPage(1); }} className={`${control} ${tab === t.id ? "!border-primary !bg-primary/10 text-primary" : ""}`}>{t.label}</button>)}</div><label className="relative w-full sm:w-72"><Search size={17} className="absolute left-3 top-3 text-slate-400" /><Input type="search" aria-label="Search media" placeholder="Search file names…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-transparent py-2.5 pl-10 pr-3 text-sm focus:border-primary focus:outline-none dark:border-zinc-700" maxLength={200} /></label></div>
            <div className={`flex flex-wrap justify-between gap-2 text-xs ${muted}`}><span>{data ? `${data.meta.total} matching files` : "Loading files…"} · Newest first</span><span>{summary ? `${formatSize(summary.bytes)} stored` : ""} · Up to 100 MB per file</span></div>
        </section>
        {error?.key === key && <div role="alert" className="rounded-xl bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">{error.message} <button className="btn underline" onClick={() => setRevision((r) => r + 1)}>Retry</button></div>}
        {!data && error?.key !== key && <div role="status" className="py-16 text-center"><Spin /><p className={`mt-3 text-sm ${muted}`}>Loading your media…</p></div>}
        {data && !data.data.length && <div className="card space-y-3 p-12 text-center dark:bg-[#1A1D21]"><FolderOpen size={40} className="mx-auto text-primary" /><h2 className="text-xl font-semibold">{accountId || query || tab !== "all" ? "No matching files" : "Your library starts here"}</h2><p className={`text-sm ${muted}`}>{accountId || query || tab !== "all" ? "Try another account, name or media type, or view all workspace media." : "Upload images, videos, audio, documents or ZIP files. Files uploaded while creating posts appear here automatically."}</p>{(accountId || query || tab !== "all") && <button className={control} onClick={() => { setAccountId(""); setSearch(""); setTab("all"); setPage(1); }}>Clear filters</button>}</div>}
        {data && <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{data.data.map((file) => <article key={file._id} className="card overflow-hidden dark:bg-[#1A1D21]">
            <button aria-label={`Preview ${file.originalName}`} onClick={() => setPreview(file)} className="btn relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-slate-100 dark:bg-zinc-800">
                {kind(file) === "image" && safeUrl(file) ? <img src={file.thumbnailUrl || safeUrl(file)} alt={file.originalName} loading="lazy" className="h-full w-full object-cover" /> : kind(file) === "video" ? <Video size={42} className="text-primary" /> : kind(file) === "audio" ? <Music2 size={42} className="text-primary" /> : <FileText size={42} className="text-primary" />}
                <span className="absolute bottom-3 left-3 rounded-lg bg-black/65 px-2 py-1 text-xs font-medium text-white">{kind(file) === "raw" ? "File" : kind(file) === "audio" ? "Audio" : kind(file) === "video" ? "Video" : "Image"}</span>
            </button>
            <div className="space-y-3 p-4"><h2 className="truncate text-sm font-semibold" title={file.originalName}>{file.originalName}</h2><div className={`flex justify-between gap-2 text-xs ${muted}`}><span>{formatSize(file.size)}</span><time>{file.createdAt ? new Date(file.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Date unavailable"}</time></div><div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-zinc-800"><button onClick={() => setPreview(file)} className="btn text-sm font-semibold text-primary">Preview</button><div className="flex gap-1"><a href={safeUrl(file)} download={file.originalName} target="_blank" rel="noopener noreferrer" aria-label={`Open original ${file.originalName}`} className="btn rounded-lg p-2 hover:bg-primary/10"><Download size={17} /></a><button onClick={() => { setDeleting(file); setDeleteError(""); }} aria-label={`Delete ${file.originalName}`} className="btn rounded-lg p-2 text-rose-600 hover:bg-rose-500/10"><Trash2 size={17} /></button></div></div></div>
        </article>)}</div>}
        {data && data.meta.totalPages > 1 && <nav aria-label="Media pagination" className="flex items-center justify-between gap-3"><button className={control} disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span className={`text-sm ${muted}`}>Page {page} of {data.meta.totalPages}</span><button className={control} disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>Next</button></nav>}
        <Modal open={!!preview} title={preview?.originalName} onCancel={() => setPreview(null)} footer={null} width={800} destroyOnHidden>
            {preview && <div className="space-y-4">{kind(preview) === "image" ? <img src={safeUrl(preview)} alt={preview.originalName} className="max-h-[65vh] w-full rounded-xl object-contain" /> : kind(preview) === "video" ? <video key={preview._id} src={safeUrl(preview)} controls preload="metadata" className="max-h-[65vh] w-full rounded-xl" /> : kind(preview) === "audio" ? <audio key={preview._id} src={safeUrl(preview)} controls preload="metadata" className="w-full" /> : <div className="py-10 text-center"><FileText className="mx-auto mb-4 text-primary" size={44} /><a className="text-primary underline" href={safeUrl(preview)} target="_blank" rel="noopener noreferrer">Open file</a></div>}<p className="text-sm text-slate-500">{formatSize(preview.size)} · {preview.mimeType}{preview.width && preview.height ? ` · ${preview.width} × ${preview.height}` : ""}</p></div>}
        </Modal>
        <Modal open={!!deleting} title="Delete this file?" onCancel={() => { if (!deleteBusy) setDeleting(null); }} closable={!deleteBusy} mask={{ closable: !deleteBusy }} keyboard={!deleteBusy} centered footer={<div className="flex justify-end gap-2"><button className={control} disabled={deleteBusy} onClick={() => setDeleting(null)}>Keep file</button><button className="btn rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50" disabled={deleteBusy} onClick={() => void confirmDelete()}>{deleteBusy ? "Deleting…" : "Delete permanently"}</button></div>}>
            <p className="break-words text-sm"><strong>{deleting?.originalName}</strong> will be permanently removed from your library and storage.</p><p className="mt-3 text-sm text-slate-500">Published social posts will remain on their platforms. Files attached to unfinished posts must be removed from those posts first.</p>
            {deleteError && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{deleteError}</p>}
        </Modal>
    </div>;
}

export default function MediaLibraryComponent() {
    return <WorkspaceContent>{(id) => <Library key={id} workspaceId={id} />}</WorkspaceContent>;
}
