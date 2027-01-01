import type { Person as PersonData } from "@/lib/platform-api";

export function Person({ person }: { person: Pick<PersonData, "name" | "email"> | null | undefined }) {
    if (!person) return <span className="text-slate-500 dark:text-zinc-400">Deleted user</span>;
    return (
        <span className="block min-w-0">
            <span className="block font-medium text-slate-900 dark:text-zinc-100">{person.name}</span>
            <span className="block text-xs text-slate-500 dark:text-zinc-400 break-all">{person.email}</span>
        </span>
    );
}
