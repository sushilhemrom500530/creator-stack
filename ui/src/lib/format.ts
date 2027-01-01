import dayjs from "dayjs";

/** `amount` is in the currency's smallest unit, as Stripe reports it. */
export function money(amount: number, currency = "usd"): string {
    const format = new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() });
    const value = amount / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2);
    return Number.isInteger(value)
        ? new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value)
        : format.format(value);
}
export const date = (value?: string | null) => (value ? dayjs(value).format("D MMM YYYY") : "—");
export const dateTime = (value?: string | null) => (value ? dayjs(value).format("D MMM YYYY, HH:mm") : "—");
export const number = (value: number) => value.toLocaleString("en-US");
/** "partially_published" becomes "Partially published". */
export const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
export const limitText = (value: number | null | undefined) => (value === null || value === undefined ? "Unlimited" : number(value));
