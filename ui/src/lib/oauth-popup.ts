/**
 * Popup-based OAuth for connecting social accounts.
 *
 * Flow: the opener opens a centred popup synchronously on click (so popup blockers allow it),
 * fetches the authorization URL, then navigates the popup to the provider's compact consent
 * dialog. The API callback lands the popup on /oauth/complete, which finishes the connection and reports the result
 * via BroadcastChannel (works even when the provider's Cross-Origin-Opener-Policy severs
 * `window.opener`) plus postMessage as a fallback, then closes itself.
 */

export const OAUTH_RESULT_CHANNEL = "creator-stack:social-oauth";
export const OAUTH_RESULT_MESSAGE_TYPE = "social-oauth-result";

export type OAuthResultStatus = "success" | "error" | "cancelled";

export interface OAuthResult {
    type: typeof OAUTH_RESULT_MESSAGE_TYPE;
    status: OAuthResultStatus;
    platform: string;
    message?: string;
    accountId?: string;
    accountName?: string;
    /** Facebook: 'profile' = the person's own account (the primary connection). */
    connectionType?: string;
    /** Facebook: Pages connected in the same login, alongside the main account. */
    pagesConnected?: number;
}

/** Success message after connecting: the main Facebook account, plus any Pages shared in the same login. */
export function connectedMessage(platformLabel: string, accountName?: string, connectionType?: string, pagesConnected = 0): string {
    if (connectionType === "profile") {
        const who = accountName || "Your Facebook account";
        if (pagesConnected > 0) {
            return `${who} is connected, plus ${pagesConnected} Page${pagesConnected === 1 ? "" : "s"}. You're ready to post.`;
        }
        return `${who} is connected. You're ready to post.`;
    }
    return accountName ? `${accountName} is connected and ready to publish.` : `${platformLabel} connected — ready to publish.`;
}

const PLATFORM_LABELS: Record<string, string> = {
    facebook: "Facebook", instagram: "Instagram", threads: "Threads", linkedin: "LinkedIn", x: "X",
    youtube: "YouTube", tiktok: "TikTok", pinterest: "Pinterest", whatsapp: "WhatsApp",
};
/** Unknown names come from an edited address, so they are not repeated on screen. */
export const platformName = (platform?: string) => (platform && Object.hasOwn(PLATFORM_LABELS, platform) ? PLATFORM_LABELS[platform] : "The platform");

const RESULT_KEY = "creator-stack:oauth-result";

/** Without a popup, the result waits in this tab for the Connected Accounts page. It is never read from the address. */
export function rememberOAuthResult(result: OAuthResult) {
    sessionStorage.setItem(RESULT_KEY, JSON.stringify(result));
}
export function takeOAuthResult(): OAuthResult | null {
    const stored = sessionStorage.getItem(RESULT_KEY);
    sessionStorage.removeItem(RESULT_KEY);
    try {
        const result: unknown = JSON.parse(stored || "null");
        return isOAuthResult(result) ? result : null;
    } catch { return null; }
}

export function isOAuthResult(value: unknown): value is OAuthResult {
    return (
        !!value &&
        typeof value === "object" &&
        (value as OAuthResult).type === OAUTH_RESULT_MESSAGE_TYPE &&
        typeof (value as OAuthResult).status === "string"
    );
}

/** Opens an empty, centred popup sized for the provider's compact dialog. Returns null if blocked. */
export function openCenteredPopup(name: string, width = 600, height = 700): Window | null {
    if (typeof window === "undefined") return null;

    const dualLeft = window.screenLeft ?? window.screenX ?? 0;
    const dualTop = window.screenTop ?? window.screenY ?? 0;
    const viewportW = window.outerWidth || document.documentElement.clientWidth || screen.width;
    const viewportH = window.outerHeight || document.documentElement.clientHeight || screen.height;
    const w = Math.min(width, screen.availWidth);
    const h = Math.min(height, screen.availHeight);
    const left = Math.max(0, dualLeft + (viewportW - w) / 2);
    const top = Math.max(0, dualTop + (viewportH - h) / 2);

    const features = [
        "popup=yes",
        `width=${Math.round(w)}`,
        `height=${Math.round(h)}`,
        `left=${Math.round(left)}`,
        `top=${Math.round(top)}`,
        "resizable=yes",
        "scrollbars=yes",
    ].join(",");

    const popup = window.open("", name, features);
    if (!popup || popup.closed) return null;

    renderPopupPlaceholder(popup);
    return popup;
}

/** Shows a branded "Opening …" screen while the authorization URL is fetched. */
function renderPopupPlaceholder(popup: Window) {
    try {
        const doc = popup.document;
        doc.title = "Connecting…";
        doc.body.style.cssText =
            "margin:0;height:100vh;display:flex;align-items:center;justify-content:center;" +
            "font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f4f5;color:#52525b;";
        doc.body.innerHTML =
            '<div style="text-align:center">' +
            '<div style="width:32px;height:32px;margin:0 auto 14px;border:3px solid #e4e4e7;border-top-color:#7c3aed;' +
            'border-radius:50%;animation:s .8s linear infinite"></div>' +
            '<div style="font-size:14px">Opening secure sign-in…</div></div>' +
            "<style>@keyframes s{to{transform:rotate(360deg)}}</style>";
    } catch {
        // Cross-origin or already navigated: nothing to render.
    }
}

/**
 * Subscribes to the result of ONE connect attempt (call it per attempt). Each result arrives
 * twice (BroadcastChannel + postMessage); only the first is delivered. Returns an unsubscribe function.
 */
export function listenForOAuthResult(onResult: (result: OAuthResult) => void): () => void {
    let delivered = false;
    const handle = (data: unknown) => {
        if (delivered || !isOAuthResult(data)) return;
        delivered = true;
        onResult(data);
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(OAUTH_RESULT_CHANNEL);
        channel.onmessage = (event) => handle(event.data);
    }

    const onMessage = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        handle(event.data);
    };
    window.addEventListener("message", onMessage);

    return () => {
        channel?.close();
        window.removeEventListener("message", onMessage);
    };
}

/** Called from the popup's landing page: hands the result to the opener tab. */
export function publishOAuthResult(result: OAuthResult) {
    if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel(OAUTH_RESULT_CHANNEL);
        channel.postMessage(result);
        channel.close();
    }
    try {
        window.opener?.postMessage(result, window.location.origin);
    } catch {
        // Opener gone or cross-origin: BroadcastChannel already delivered it.
    }
}
