import { redirect } from "next/navigation";

/** Accounts are managed on the Connected platforms page. */
export default function AccountManagePage() {
    redirect("/admin/connected-platforms");
}
